import AppKit
import ScreenCaptureKit
import CoreImage

// One in-memory frame. No screen capture starts until the user clicks Live screen.
private final class FrameSink: NSObject, SCStreamOutput, SCStreamDelegate {
    private let lock = NSLock()
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var jpeg: String?
    private var sequence = 0
    private var failed = false

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        lock.lock()
        failed = true
        jpeg = nil
        lock.unlock()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let status = attachments.first?[.status] as? Int, status == SCFrameStatus.complete.rawValue,
              let buffer = sample.imageBuffer else {return}
        autoreleasepool {
            let img = CIImage(cvPixelBuffer:buffer)
            guard let rgb = CGColorSpace(name: CGColorSpace.sRGB),
                  let bytes = context.jpegRepresentation(of: img, colorSpace: rgb, options: [CIImageRepresentationOption(rawValue:kCGImageDestinationLossyCompressionQuality as String):0.81]) else {return}
            let value = "data:image/jpeg;base64," + bytes.base64EncodedString()
            lock.lock()
            jpeg = value
            sequence += 1
            lock.unlock()
        }
    }

    func frame(_ previous:Int) -> [String:Any]? {
        lock.lock()
        defer {lock.unlock()}
        if failed {return nil}
        var result:[String:Any] = ["sequence":sequence]
        if previous != sequence, let jpeg {result["image"] = jpeg}
        return result
    }
}

@MainActor final class LiveScreen {
    private var active:SCStream?
    private var frames:FrameSink?
    private var session = UUID()
    private var watchdog:Timer?
    private var lastPoll = Date()
    func stop() {
        session = UUID()
        watchdog?.invalidate()
        watchdog = nil
        let old = active
        active = nil
        frames = nil
        old?.stopCapture(completionHandler:{_ in})
    }

    func handle(_ body:[String:Any],reply:@escaping (Any?,String?)->Void) {
        switch body["op"] as? String {
        case "liveStop":
            stop()
            reply(["ok":true],nil)
        case "liveFrame":
            lastPoll = Date()
            guard let data = frames?.frame(body["sequence"] as? Int ?? -1)
            else {stop();reply(nil,"Screen sharing stopped. Start a new session to resume.");return}
            reply(data,nil)
        case "liveStart":
            stop()
            let id = session
            Task {
                do {
                    let content = try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
                    guard id == session, let screen = content.displays.first(where:{$0.displayID == CGMainDisplayID()}),
                          let own = content.applications.first(where:{$0.processID == ProcessInfo.processInfo.processIdentifier}) else {
                        reply(nil,"No display available. Try again from your main display.");return
                    }
                    let filter = SCContentFilter(display:screen,excludingApplications:[own],exceptingWindows:[])
                    let config = SCStreamConfiguration()
                    config.width = min(1600,screen.width)
                    config.height = config.width * screen.height / max(screen.width,1)
                    config.minimumFrameInterval = CMTime(value:1,timescale:12)
                    config.capturesAudio = false
                    config.showsCursor = true
                    config.queueDepth = 3
                    config.pixelFormat = kCVPixelFormatType_32BGRA
                    let sink = FrameSink()
                    let source = SCStream(filter:filter,configuration:config,delegate:sink)
                    try source.addStreamOutput(sink,type:.screen,sampleHandlerQueue:DispatchQueue(label:"local.skydive.frames",qos:.userInitiated))
                    try await source.startCapture()
                    guard session == id else {
                        try? await source.stopCapture()
                        reply(nil,"Screen sharing stopped.")
                        return
                    }
                    active = source
                    frames = sink
                    lastPoll = Date()
                    watchdog = Timer.scheduledTimer(withTimeInterval:3,repeats:true) { [weak self] _ in
                        Task { @MainActor in
                            if let self, Date().timeIntervalSince(self.lastPoll) > 12 {self.stop()}
                        }
                    }
                    reply(["ok":true],nil)
                } catch {
                    reply(nil,"Allow Skydive Local in System Settings → Privacy & Security → Screen Recording, then quit and reopen the app.")
                }
            }
        default:reply(nil,"Unknown screen request.")
        }
    }
}
