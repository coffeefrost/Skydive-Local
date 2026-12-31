import AppKit
import AVFoundation

// Output the format consumed by VoiceEngine. All blocking writes happen off the audio thread.
final class VoicePCM {
    private let converter: AVAudioConverter
    private let output: AVAudioFormat
    private let queue = DispatchQueue(label:"local.skydive.mic", qos:.userInitiated)
    private let slots = DispatchSemaphore(value:12)
    private let pipe:FileHandle
    init?(_ format: AVAudioFormat, to pipe:FileHandle) {
        guard let out = AVAudioFormat(commonFormat:.pcmFormatInt16,sampleRate:16000,channels:1,interleaved:true),
              let transform = AVAudioConverter(from:format,to:out) else {return nil}
        self.output=out
        self.pipe=pipe
        converter=transform
    }
    func push(_ input: AVAudioPCMBuffer) {
        guard input.frameLength>0, let samples=input.floatChannelData,
              slots.wait(timeout:.now()) == .success else {return}
        guard let copy=AVAudioPCMBuffer(pcmFormat:input.format,frameCapacity:input.frameLength),
              let dest=copy.floatChannelData else {slots.signal();return}
        copy.frameLength=input.frameLength
        let channels=Int(input.format.channelCount)
        for channel in 0..<(input.format.isInterleaved ? 1 : channels) {
            dest[channel].update(from:samples[channel],count:Int(input.frameLength)*input.stride)
        }
        queue.async { [self] in
            defer {slots.signal()}
            let size=AVAudioFrameCount(ceil(Double(copy.frameLength)*16000/copy.format.sampleRate))+64
            guard let converted=AVAudioPCMBuffer(pcmFormat:output,frameCapacity:size) else {return}
            var supplied=false
            var error:NSError?
            let result=converter.convert(to:converted,error:&error) { _, status in
                if supplied {status.pointee = .noDataNow; return nil}
                supplied=true
                status.pointee = .haveData
                return copy
            }
            if result != .error, converted.frameLength>0, let bytes=converted.int16ChannelData {
                try? pipe.write(contentsOf:Data(bytes:bytes[0],count:Int(converted.frameLength)*2))
            }
        }
    }
    func end(){queue.async { [self] in try? pipe.close() }}
}

@MainActor
final class VoiceStream {
    private var session:UUID?
    private var proc:Process?
    private var audio:AVAudioEngine?
    private var pcm:VoicePCM?
    private let speaker=AVSpeechSynthesizer()
    private var reply:((Any?,String?)->Void)?
    private var watching:Timer?
    private var previousSpeech=""
    private var speechEnded=Date.distantPast
    private var talking=false
    private var suppressed=false
    private var lastAudio=Date()
    var running:Bool {session != nil}
    var emit:(([String:String])->Void)?

    func begin(_ callback:@escaping (Any?,String?)->Void) {
        guard !running else {callback(nil,"Voice is already running.");return}
        let id=UUID()
        session=id
        reply=callback
        AVCaptureDevice.requestAccess(for:.audio) { [weak self] granted in
            DispatchQueue.main.async {
                guard let self, self.session==id else{return}
                guard granted else {
                    self.end("Allow Skydive Local in System Settings → Privacy & Security → Microphone, then try again.")
                    return
                }
                self.spawn(id)
            }
        }
    }
    private func spawn(_ id:UUID) {
        let input=Pipe(), output=Pipe(), child=Process()
        child.executableURL=Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/VoiceEngine")
        child.standardOutput=output
        child.standardInput=input
        child.standardError=FileHandle.nullDevice
        child.environment=["VECLIB_MAXIMUM_THREADS":"1","OMP_NUM_THREADS":"1"]
        proc=child
        do{try child.run()}catch{end("Could not load the offline voice engine.");return}
        let reader=output.fileHandleForReading
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            var data=Data()
            while true {
                let bytes=reader.availableData
                if bytes.isEmpty {break}
                data.append(bytes)
                while let newline=data.firstIndex(of:10){
                    let line=Data(data[..<newline])
                    data.removeSubrange(...newline)
                    DispatchQueue.main.async {
                        guard let self, self.session==id, let object=try? JSONSerialization.jsonObject(with:line) as? [String:Any] else{return}
                        if object["ready"] as? Bool == true {self.listen(input.fileHandleForWriting,id)}
                        else if let value=object["text"] as? String {self.onWords(value,final:true)}
                        else if let value=object["partial"] as? String {self.onWords(value,final:false)}
                    }
                }
            }
            DispatchQueue.main.async {
                if self?.session==id {self?.end("Speech recognition stopped. Start Live voice again.")}
            }
        }
    }
    private func listen(_ pipe:FileHandle,_ id:UUID) {
        let engine=AVAudioEngine()
        let mic=engine.inputNode
        let format=mic.outputFormat(forBus:0)
        guard format.sampleRate>0,format.channelCount>0,format.commonFormat == .pcmFormatFloat32,
              let sink=VoicePCM(format,to:pipe) else {end("Choose an available microphone in Sound settings.");return}
        pcm=sink
        audio=engine
        mic.installTap(onBus:0,bufferSize:2048,format:nil) {buffer,_ in sink.push(buffer)}
        do {engine.prepare();try engine.start()}catch{end("Could not start microphone input. Check Sound settings.");return}
        watching=Timer.scheduledTimer(withTimeInterval:0.12,repeats:true){[weak self] _ in
            Task { @MainActor in
                guard let self,self.session==id else{return}
                if self.audio?.isRunning != true {self.end("The microphone disconnected. Select an input and restart voice.");return}
                self.updateSpeaker()
            }
        }
        reply?(["ready":true],nil)
        reply=nil
    }
    private func updateSpeaker(){
        if talking && !speaker.isSpeaking && Date().timeIntervalSince(lastAudio)>0.4 {
            speechEnded=Date()
            talking=false
            emit?(["event":"listening"])
        }
    }
    func say(_ text:String) {
        guard running,!text.isEmpty else{return}
        quiet()
        previousSpeech=text.lowercased()
        let speech=AVSpeechUtterance(string:String(text.prefix(620)))
        speech.voice=AVSpeechSynthesisVoice(language:"en-US")
        speech.rate=AVSpeechUtteranceDefaultSpeechRate
        talking=true
        lastAudio=Date()
        speaker.speak(speech)
        emit?(["event":"speaking"])
    }
    func quiet(){
        speaker.stopSpeaking(at:.immediate)
        if talking {speechEnded=Date();talking=false;emit?(["event":"listening"])}
    }
    private func onWords(_ text:String,final:Bool) {
        guard !text.isEmpty else {if final {suppressed=false};return}
        let words=text.lowercased()
        let interrupt=["stop","stop talking","quiet","cancel","stop listening","end voice","stop voice","stop everything","stop sharing"].contains(words)
        if interrupt && final {
            quiet()
            suppressed=false
            emit?(["event":"phrase","text":words]);return
        }
        // Never accept feedback from the speakers as a new Mac command.
        if talking || speaker.isSpeaking {
            suppressed=true
            if interrupt && !previousSpeech.contains(words) {quiet()}
        }
        if Date().timeIntervalSince(speechEnded)<1.1 && previousSpeech.contains(words) {suppressed=true}
        if suppressed {if final {suppressed=false};return}
        emit?(["event":final ? "phrase":"partial","text":text])
    }
    func end(_ error:String?=nil){
        let hadSession=running
        session=nil
        watching?.invalidate()
        watching=nil
        quiet()
        suppressed=false
        audio?.stop()
        audio?.inputNode.removeTap(onBus:0)
        audio=nil
        pcm?.end()
        pcm=nil
        if let child=proc,child.isRunning {child.terminate()}
        proc=nil
        if let callback=reply {reply=nil;callback(nil,error ?? "Voice stopped.")}
        else if hadSession {emit?(["event":"ended","text":error ?? ""])}
    }
}
