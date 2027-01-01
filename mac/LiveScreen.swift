import AppKit
import ApplicationServices
import ScreenCaptureKit
import CoreImage
import ImageIO

// Keep a single image and a tiny nonpersistent visual fingerprint in memory.
// Capture only starts from the user's explicit Live Screen / Live Assist control.
private struct FrameRecord {
    let jpeg: String
    let sequence: Int
    let signature: [UInt8]
}
private struct GroundingMatch {
    let point: LocalGrounding.Point
    let source: String
}
// A slow AX IPC or native OCR call cannot be force-interrupted safely. This
// bounded job may finish in the background, but cannot start a second stage
// after its reservation is cancelled or the original deadline has passed.
private final class GroundingAttempt {
    private let lock = NSLock()
    private let deadline = ProcessInfo.processInfo.systemUptime + 3.5
    private var cancelled = false
    func cancel() {
        lock.lock()
        cancelled = true
        lock.unlock()
    }
    func remaining() -> TimeInterval {
        lock.lock()
        defer {lock.unlock()}
        return cancelled ? 0 : max(0,deadline - ProcessInfo.processInfo.systemUptime)
    }
}
private final class FrameSink: NSObject, SCStreamOutput, SCStreamDelegate {
    static let sampleWidth = 64
    static let sampleHeight = 40
    private let lock = NSLock()
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var latest: FrameRecord?
    private var sequence = 0
    private var lastSignal: TimeInterval = 0
    private var failed = false
    var failure: (() -> Void)?

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        lock.lock()
        failed = true
        latest = nil
        lock.unlock()
        failure?()
    }

    private func fingerprint(_ buffer: CVPixelBuffer) -> [UInt8]? {
        guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA else {return nil}
        guard CVPixelBufferLockBaseAddress(buffer,.readOnly) == kCVReturnSuccess else {return nil}
        defer {CVPixelBufferUnlockBaseAddress(buffer,.readOnly)}
        guard let bytes = CVPixelBufferGetBaseAddress(buffer)?.assumingMemoryBound(to:UInt8.self) else {return nil}
        let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer)
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        guard width > 0, height > 0, stride >= width * 4 else {return nil}
        var result = [UInt8]()
        result.reserveCapacity(Self.sampleWidth * Self.sampleHeight)
        for row in 0..<Self.sampleHeight {
            let y = min(height - 1,(row*height + height/2)/Self.sampleHeight)
            for column in 0..<Self.sampleWidth {
                let x = min(width - 1,(column*width + width/2)/Self.sampleWidth)
                let i = y*stride + x*4
                // CVPixelBuffer rows are top-to-bottom, matching display-normalized x/y.
                result.append(UInt8((Int(bytes[i]) + 2*Int(bytes[i+1]) + Int(bytes[i+2]))/4))
            }
        }
        return result
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let raw = attachments.first?[.status] as? NSNumber else {return}
        let status = raw.intValue
        // SCK marks unchanged desktops as idle; the last complete image remains
        // valid only while the stream continues reporting idle/complete frames.
        if status == SCFrameStatus.idle.rawValue {
            lock.lock()
            if !failed && latest != nil {lastSignal = ProcessInfo.processInfo.systemUptime}
            lock.unlock()
            return
        }
        guard status == SCFrameStatus.complete.rawValue, let buffer = sample.imageBuffer else {
            // Blank, suspended or otherwise unavailable frames invalidate a
            // previously usable visual target immediately. Ignore startup
            // placeholders before the first complete frame.
            lock.lock()
            let hadImage = latest != nil
            if hadImage {
                latest = nil
                lastSignal = 0
                failed = true
            }
            lock.unlock()
            if hadImage {failure?()}
            return
        }
        autoreleasepool {
            let img = CIImage(cvPixelBuffer:buffer)
            guard let signature = fingerprint(buffer),
                  let rgb = CGColorSpace(name: CGColorSpace.sRGB),
                  let bytes = context.jpegRepresentation(of: img, colorSpace: rgb, options: [CIImageRepresentationOption(rawValue:kCGImageDestinationLossyCompressionQuality as String):0.81]) else {return}
            let value = "data:image/jpeg;base64," + bytes.base64EncodedString()
            lock.lock()
            if !failed {
                sequence += 1
                latest = FrameRecord(jpeg:value,sequence:sequence,signature:signature)
                lastSignal = ProcessInfo.processInfo.systemUptime
            }
            lock.unlock()
        }
    }

    func frame(_ previous:Int) -> [String:Any]? {
        lock.lock()
        defer {lock.unlock()}
        if failed {return nil}
        let available = latest != nil && ProcessInfo.processInfo.systemUptime - lastSignal <= 2.5
        var result:[String:Any] = ["sequence":sequence,"available":available]
        if available, previous != sequence, let latest {result["image"] = latest.jpeg}
        return result
    }

    func current() -> FrameRecord? {
        lock.lock()
        defer {lock.unlock()}
        guard !failed, ProcessInfo.processInfo.systemUptime - lastSignal <= 2.5 else {return nil}
        return latest
    }
}

@MainActor final class LiveScreen {
    private struct Display: Equatable {
        let id: CGDirectDisplayID
        let bounds: CGRect
        let pixelsWide: Int
        let pixelsHigh: Int
        init() {
            let display = CGMainDisplayID()
            id = display
            bounds = CGDisplayBounds(display)
            pixelsWide = CGDisplayPixelsWide(display)
            pixelsHigh = CGDisplayPixelsHigh(display)
        }
    }
    private struct Surface: Equatable {
        let id: CGWindowID
        let pid: pid_t
        let layer: Int
        let bounds: CGRect
    }
    private struct Reservation {
        let token = UUID().uuidString
        let captureID: UUID
        let voiceID: String
        let frame: FrameRecord
        let display: Display
        let frontPID: pid_t
        let surfaces: [Surface]
        let time = ProcessInfo.processInfo.systemUptime
        var localPoint: LocalGrounding.Point? = nil
    }
    struct PointTarget {
        let point: CGPoint
        let bounds: CGRect
        fileprivate let captureID: UUID
        fileprivate let displayID: CGDirectDisplayID
        fileprivate let pixelsWide: Int
        fileprivate let pixelsHigh: Int
        fileprivate let frontPID: pid_t
        fileprivate let targetID: CGWindowID
        fileprivate let targetPID: pid_t
        fileprivate let targetBounds: CGRect
    }

    private var active: SCStream?
    private var frames: FrameSink?
    private var session = UUID()
    private var display: Display?
    private var reservation: Reservation?
    private struct PendingSnapshot {
        let token: String
        let label: String
        let result: [String:Any]
        let reply: (Any?,String?) -> Void
    }
    private var pendingSnapshot: PendingSnapshot?
    // Independent lanes: a cold OCR or stalled AX IPC must not block the
    // other resolver on a later spoken request. Each lane has at most ONE
    // work item until the synchronous framework call actually returns.
    private var axJob: UUID?
    private var ocrJob: UUID?
    private var groundingAttempt: GroundingAttempt?
    private let axQueue = DispatchQueue(label:"local.skydive.ax-grounding",qos:.userInitiated)
    private let ocrQueue = DispatchQueue(label:"local.skydive.ocr-grounding",qos:.userInitiated)
    private var watchdog: Timer?
    private var lastPoll = ProcessInfo.processInfo.systemUptime
    private var began = ProcessInfo.processInfo.systemUptime
    private var pendingStart: ((Any?,String?)->Void)?
    var onEnded: ((String) -> Void)?
    var running: Bool {active != nil}
    private var permission: String {
        "Allow Skydive Local in System Settings → Privacy & Security → Screen Recording (or Screen & System Audio Recording). Quit and reopen this exact app after enabling it."
    }

    func cancelPoint() {
        reservation = nil
        groundingAttempt?.cancel()
        groundingAttempt = nil
        let pending = pendingSnapshot
        pendingSnapshot = nil
        pending?.reply(nil,"Point cancelled. No click was sent.")
    }

    // A late completion from an old UI request must not cancel a fresh
    // spoken arm or reservation. Global stop/new speech still uses cancelPoint().
    func cancelPoint(token: String) {
        guard reservation?.token == token else {return}
        cancelPoint()
    }

    func stop(_ reason: String? = nil) {
        session = UUID()
        cancelPoint()
        watchdog?.invalidate()
        watchdog = nil
        let previous = active
        active = nil
        frames = nil
        display = nil
        previous?.stopCapture(completionHandler:{_ in})
        let pending = pendingStart
        pendingStart = nil
        pending?(nil,reason ?? "Screen sharing stopped.")
        if let reason {onEnded?(reason)}
    }

    private func visibleSurfaces() -> [Surface] {
        guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] else {return []}
        return windows.compactMap { w -> Surface? in
            guard let id = w[kCGWindowNumber as String] as? CGWindowID,
                  let pid = w[kCGWindowOwnerPID as String] as? pid_t,
                  let layer = w[kCGWindowLayer as String] as? Int,
                  ((w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1) > 0,
                  let raw = w[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation:raw as CFDictionary),
                  bounds.width > 1, bounds.height > 1 else {return nil}
            return Surface(id:id,pid:pid,layer:layer,bounds:bounds)
        }
    }

    private func visibleTarget(_ point: CGPoint, _ surfaces: [Surface]) -> Surface? {
        // Never move to a target covered by our widget, a floating dialog or
        // another window excluded from the capture. Do not activate other apps.
        guard let hit = surfaces.first(where: { $0.bounds.contains(point) }),
              hit.pid != ProcessInfo.processInfo.processIdentifier,
              hit.layer == 0,
              let app = NSRunningApplication(processIdentifier:hit.pid),
              app.activationPolicy == .regular, !app.isHidden, !app.isTerminated else {return nil}
        return hit
    }

    // Return the exact current JPEG, not a second capture after the UI has
    // already sent an image to Codex. Only a native finalized voice arm grants
    // a point token; ordinary queries need not create one.
    func snapshot(voiceID: String, pointLabel: String?, reply: @escaping (Any?,String?) -> Void) {
        cancelPoint()
        guard running, let display, display == Display(), CGPreflightScreenCaptureAccess(),
              let image = frames?.current(),
              let front = NSWorkspace.shared.frontmostApplication?.processIdentifier else {
            reply(nil,"No current screen frame. Wait for the live preview or restart Screen Recording.");return
        }
        let surfaces = visibleSurfaces()
        let own = ProcessInfo.processInfo.processIdentifier
        let name = surfaces.first(where: {$0.layer == 0 && $0.pid != own && $0.bounds.intersects(display.bounds)})
            .flatMap { NSRunningApplication(processIdentifier:$0.pid)?.localizedName } ?? "Main display"
        var result: [String:Any] = ["image":image.jpeg,"app":name,"sequence":image.sequence]
        guard let label = pointLabel else {reply(result,nil);return}
        guard !surfaces.isEmpty else {reply(nil,"No visible target window.");return}
        let ticket = Reservation(captureID:session,voiceID:voiceID,frame:image,display:display,frontPID:front,surfaces:surfaces)
        reservation = ticket
        result["token"] = ticket.token

        // First try an exact unique accessibility label, restricted to the
        // captured foreground app's focused window (never Skydive itself).
        // OCR then sees only this authorized JPEG and the same native speech
        // label. Ambiguity or timeout returns the original token + image for
        // Codex fallback. The outer deadline includes both stages, not each.
        let ticketID = ticket.token
        let jpeg = image.jpeg
        let foreground = NSRunningApplication(processIdentifier:front)
        let canUseAX = front != own && AXIsProcessTrusted() && foreground?.activationPolicy == .regular
            && foreground?.isHidden == false && foreground?.isTerminated == false
        guard (canUseAX && axJob == nil) || (ocrJob == nil && jpeg.utf8.count <= 4_500_000)
        else {reply(result,nil);return}
        let displayID = display.id, displayBounds = display.bounds
        let attempt = GroundingAttempt()
        groundingAttempt = attempt
        pendingSnapshot = PendingSnapshot(token:ticketID,label:label,result:result,reply:reply)
        DispatchQueue.main.asyncAfter(deadline:.now()+3.5) { [weak self] in
            attempt.cancel()
            self?.completeSnapshot(ticketID,match:nil)
        }
        if canUseAX, axJob == nil {
            let job = UUID()
            axJob = job
            axQueue.async { [weak self] in
                var match: GroundingMatch?
                let axBudget = min(0.65,attempt.remaining())
                if axBudget > 0,
                   let point = AccessibleGrounding.find(target:label,pid:front,displayID:displayID,
                        displayBounds:displayBounds,maxDuration:axBudget),
                   attempt.remaining() > 0 {
                    match = GroundingMatch(point:point,source:"ax")
                }
                let detection = match
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.axJob == job else {return}
                    // Always release this lane, even for an abandoned request.
                    self.axJob = nil
                    // Never start OCR or return a result for an obsolete token.
                    guard self.pendingSnapshot?.token == ticketID, self.groundingAttempt === attempt,
                          attempt.remaining() > 0 else {return}
                    if let detection {self.completeSnapshot(ticketID,match:detection)}
                    else {self.startOCR(ticketID,label:label,jpeg:jpeg,attempt:attempt)}
                }
            }
        } else {
            // AX busy or ineligible: use OCR only if its independent lane is free.
            startOCR(ticketID,label:label,jpeg:jpeg,attempt:attempt)
        }
    }

    private func startOCR(_ token: String, label: String, jpeg: String, attempt: GroundingAttempt) {
        guard pendingSnapshot?.token == token, groundingAttempt === attempt else {return}
        guard ocrJob == nil, attempt.remaining() >= 0.3, jpeg.utf8.count <= 4_500_000 else {
            completeSnapshot(token,match:nil);return
        }
        let job = UUID()
        ocrJob = job
        ocrQueue.async { [weak self] in
            var match: GroundingMatch?
            // A stopped request cannot start another expensive framework call.
            // A Vision call already underway cannot be interrupted, but only
            // occupies this lane, never a later AX request or its fallback.
            if attempt.remaining() >= 0.3,
               let data = Data(base64Encoded:String(jpeg.dropFirst("data:image/jpeg;base64,".count))),
               let source = CGImageSourceCreateWithData(data as CFData,nil),
               let cgImage = CGImageSourceCreateImageAtIndex(source,0,nil),
               attempt.remaining() > 0,
               let point = LocalGrounding.find(target:label,in:cgImage),
               attempt.remaining() > 0 {
                match = GroundingMatch(point:point,source:"ocr")
            }
            let detection = match
            DispatchQueue.main.async { [weak self] in
                guard let self, self.ocrJob == job else {return}
                self.ocrJob = nil
                guard self.pendingSnapshot?.token == token, self.groundingAttempt === attempt,
                      attempt.remaining() > 0 else {return}
                self.completeSnapshot(token,match:detection)
            }
        }
    }

    private func completeSnapshot(_ token: String, match: GroundingMatch?) {
        guard let pending = pendingSnapshot, pending.token == token else {return}
        pendingSnapshot = nil
        groundingAttempt?.cancel()
        groundingAttempt = nil
        guard let ticket = reservation, ticket.token == token, running,
              ticket.captureID == session, ticket.display == Display(),
              CGPreflightScreenCaptureAccess(),
              NSWorkspace.shared.frontmostApplication?.processIdentifier == ticket.frontPID else {
            reservation = nil
            pending.reply(nil,"The screen changed. Repeat your point request.");return
        }
        var result = pending.result
        if let match {
            let point = match.point
            let x = CGFloat(point.x), y = CGFloat(point.y)
            let bounds = ticket.display.bounds
            let location = CGPoint(x:bounds.minX + max(1,min(bounds.width-2,x*bounds.width)),
                                   y:bounds.minY + max(1,min(bounds.height-2,y*bounds.height)))
            // Both local resolvers must agree with the same reserved screen,
            // current visible target, and current desktop fingerprint, before
            // publishing a local hint. consumePoint repeats these checks.
            if point.x.isFinite, point.y.isFinite, (0...1).contains(point.x), (0...1).contains(point.y),
               let recent = frames?.current(),
               unchanged(ticket.frame.signature,recent.signature,at:x,y),
               let same = visibleTarget(location,ticket.surfaces),
               visibleTarget(location,visibleSurfaces()) == same,
               match.source != "ax" || same.pid == ticket.frontPID {
                reservation?.localPoint = point
                result["localPoint"] = ["x":point.x,"y":point.y,"label":pending.label,"source":match.source]
            }
        }
        pending.reply(result,nil)
    }

    private func coordinate(_ object: Any?) -> CGFloat? {
        guard let n = object as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
              n.doubleValue.isFinite, (0...1).contains(n.doubleValue) else {return nil}
        return CGFloat(n.doubleValue)
    }

    private func unchanged(_ a: [UInt8], _ b: [UInt8], at x: CGFloat, _ y: CGFloat) -> Bool {
        guard a.count == FrameSink.sampleWidth * FrameSink.sampleHeight, a.count == b.count else {return false}
        let c = min(FrameSink.sampleWidth - 1,Int(x * CGFloat(FrameSink.sampleWidth)))
        let r = min(FrameSink.sampleHeight - 1,Int(y * CGFloat(FrameSink.sampleHeight)))
        var global = 0, nearby = 0
        for i in a.indices {
            if abs(Int(a[i]) - Int(b[i])) > 25 {
                global += 1
                if abs(i % FrameSink.sampleWidth - c) <= 2 && abs(i / FrameSink.sampleWidth - r) <= 2 {nearby += 1}
                if global > 32 || nearby > 1 {return false}
            }
        }
        return true
    }

    func consumePoint(_ body: [String:Any], voiceID: String) -> PointTarget? {
        // Consume every attempt with the matching one-use token before any
        // further validation. An unrelated/old token cannot evict a newer one.
        guard let ticket = reservation, body["token"] as? String == ticket.token,
              body["session"] as? String == voiceID, voiceID == ticket.voiceID else {return nil}
        reservation = nil
        let keys: Set<String> = ["op","token","session","x","y","kind"]
        guard Set(body.keys).isSubset(of:keys),
              body["kind"] == nil || (body["kind"] as? String) == "point",
              running, ticket.captureID == session, ticket.display == Display(),
              ProcessInfo.processInfo.systemUptime - ticket.time <= 45,
              CGPreflightScreenCaptureAccess(), AXIsProcessTrusted(),
              NSWorkspace.shared.frontmostApplication?.processIdentifier == ticket.frontPID,
              let x = coordinate(body["x"]), let y = coordinate(body["y"]),
              let recent = frames?.current(),
              unchanged(ticket.frame.signature,recent.signature,at:x,y) else {return nil}
        // The local OCR result was independently selected natively; the page
        // may not replace its position with different normalized coordinates.
        if let local = ticket.localPoint,
           abs(Double(x)-local.x) > 0.000001 || abs(Double(y)-local.y) > 0.000001 {return nil}
        let bounds = ticket.display.bounds
        guard bounds.width > 4, bounds.height > 4 else {return nil}
        let point = CGPoint(x:bounds.minX + max(1,min(bounds.width-2,x*bounds.width)),
                            y:bounds.minY + max(1,min(bounds.height-2,y*bounds.height)))
        guard let same = visibleTarget(point,ticket.surfaces),
              visibleTarget(point,visibleSurfaces()) == same else {return nil}
        return PointTarget(point:point,bounds:bounds,captureID:ticket.captureID,displayID:ticket.display.id,
                           pixelsWide:ticket.display.pixelsWide,pixelsHigh:ticket.display.pixelsHigh,
                           frontPID:ticket.frontPID,targetID:same.id,targetPID:same.pid,targetBounds:same.bounds)
    }

    func pointStillValid(_ target: PointTarget) -> Bool {
        guard running, session == target.captureID, CGMainDisplayID() == target.displayID,
              CGDisplayBounds(target.displayID) == target.bounds,
              CGDisplayPixelsWide(target.displayID) == target.pixelsWide,
              CGDisplayPixelsHigh(target.displayID) == target.pixelsHigh,
              CGPreflightScreenCaptureAccess(), AXIsProcessTrusted(),
              NSWorkspace.shared.frontmostApplication?.processIdentifier == target.frontPID,
              let hit = visibleTarget(target.point,visibleSurfaces()) else {return false}
        return hit.id == target.targetID && hit.pid == target.targetPID && hit.bounds == target.targetBounds
    }

    func handle(_ body:[String:Any],reply:@escaping (Any?,String?)->Void) {
        switch body["op"] as? String {
        case "liveStop":
            stop()
            reply(["ok":true],nil)
        case "liveFrame":
            lastPoll = ProcessInfo.processInfo.systemUptime
            guard running, display == Display(), CGPreflightScreenCaptureAccess(),
                  let data = frames?.frame(body["sequence"] as? Int ?? -1) else {
                stop("Screen sharing ended or the display changed. Start a new session.")
                reply(nil,"Screen sharing ended or the display changed. Start a new session.");return
            }
            if (data["sequence"] as? Int ?? 0) == 0 && lastPoll - began > 10 {
                stop("No complete screen frames received. " + permission)
                reply(nil,"No complete screen frames received. " + permission);return
            }
            reply(data,nil)
        case "liveStart":
            stop()
            // This request is reached only after a user explicitly starts
            // capture. A grant may require restarting the ad-hoc signed app.
            guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else {reply(nil,permission);return}
            let id = session
            pendingStart = reply
            let geometry = Display()
            watchdog = Timer.scheduledTimer(withTimeInterval:1,repeats:true) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.session == id else {return}
                    let now = ProcessInfo.processInfo.systemUptime
                    if self.running {
                        if now - self.lastPoll > 12 || self.display != Display() || !CGPreflightScreenCaptureAccess() {
                            self.stop("Screen sharing stopped. Start it again when you are ready.")
                        }
                    } else if now - self.began > 15 {
                        self.stop("Screen capture took too long to start. " + self.permission)
                    }
                }
            }
            began = ProcessInfo.processInfo.systemUptime
            Task {
                var launched: SCStream?
                do {
                    let content = try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
                    guard id == session else {return}
                    guard geometry == Display(), let screen = content.displays.first(where:{$0.displayID == geometry.id}) else {
                        stop("No main display available. Reconnect the display and start again.");return
                    }
                    // Own application may be absent in SCShareableContent after
                    // launch or if its window is hidden. Absence is not a failure.
                    let own = content.applications.filter {$0.processID == ProcessInfo.processInfo.processIdentifier}
                    let filter = SCContentFilter(display:screen,excludingApplications:own,exceptingWindows:[])
                    let config = SCStreamConfiguration()
                    config.width = max(1,min(1600,geometry.pixelsWide))
                    config.height = max(1,Int((CGFloat(config.width)*geometry.bounds.height/max(geometry.bounds.width,1)).rounded()))
                    config.minimumFrameInterval = CMTime(value:1,timescale:12)
                    config.capturesAudio = false
                    // Cursor jitter must not be sent as a visual target change.
                    config.showsCursor = false
                    config.queueDepth = 3
                    config.pixelFormat = kCVPixelFormatType_32BGRA
                    let sink = FrameSink()
                    sink.failure = { [weak self] in
                        Task { @MainActor in
                            guard let self, self.session == id else {return}
                            self.stop("Screen capture was interrupted. Restart Live screen after checking Screen Recording permission.")
                        }
                    }
                    let source = SCStream(filter:filter,configuration:config,delegate:sink)
                    launched = source
                    try source.addStreamOutput(sink,type:.screen,sampleHandlerQueue:DispatchQueue(label:"local.skydive.frames",qos:.userInitiated))
                    try await source.startCapture()
                    guard session == id else {try? await source.stopCapture();return}
                    active = source
                    frames = sink
                    display = geometry
                    lastPoll = ProcessInfo.processInfo.systemUptime
                    began = lastPoll
                    let done = pendingStart
                    pendingStart = nil
                    done?(["ok":true],nil)
                } catch {
                    if let source = launched {try? await source.stopCapture()}
                    guard id == session else {return}
                    stop("Screen capture could not start. " + permission)
                }
            }
        default:reply(nil,"Unknown screen request.")
        }
    }
}
