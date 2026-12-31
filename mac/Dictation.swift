import AVFoundation
import Speech

/// A single dictation produces editable text. It never runs a command.
@MainActor
final class Dictation {
    private var reply: ((Any?, String?) -> Void)?
    private var session: UUID?
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var recognition: SFSpeechRecognitionTask?
    private var engine: AVAudioEngine?
    private var transcript = ""
    private var silence: DispatchWorkItem?

    init() {}

    func handle(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        switch body["op"] as? String {
        case "dictate":
            guard session == nil else { reply(nil, "Dictation is already active."); return }
            let id = UUID()
            session = id
            self.reply = reply
            SFSpeechRecognizer.requestAuthorization { [weak self] status in
                DispatchQueue.main.async {
                    guard let self, self.session == id else { return }
                    guard status == .authorized else {
                        self.complete(error: "Allow Skydive Local in System Settings → Privacy & Security → Speech Recognition.")
                        return
                    }
                    self.requestMicrophone(id)
                }
            }
        case "endDictation":
            if let id = session { finishListening(id) }
            reply(["ok": true], nil)
        case "cancelDictation":
            complete(discard: true)
            reply(["ok": true], nil)
        default:
            reply(nil, "Unknown dictation request.")
        }
    }

    private func requestMicrophone(_ id: UUID) {
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
            DispatchQueue.main.async {
                guard let self, self.session == id else { return }
                guard granted else {
                    self.complete(error: "Allow Skydive Local in System Settings → Privacy & Security → Microphone.")
                    return
                }
                self.listen(id)
            }
        }
    }

    private func listen(_ id: UUID) {
        guard let speech = SFSpeechRecognizer() ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US")),
              speech.isAvailable else {
            complete(error: "Apple Speech Recognition is unavailable. Check your language and connection or type instead.")
            return
        }
        let audio = AVAudioEngine()
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            complete(error: "Choose a working microphone in System Settings → Sound → Input.")
            return
        }
        let bufferRequest = SFSpeechAudioBufferRecognitionRequest()
        bufferRequest.taskHint = .dictation
        bufferRequest.shouldReportPartialResults = true
        bufferRequest.requiresOnDeviceRecognition = speech.supportsOnDeviceRecognition
        bufferRequest.addsPunctuation = true
        request = bufferRequest
        recognizer = speech
        engine = audio
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            bufferRequest.append(buffer)
        }
        do {
            audio.prepare()
            try audio.start()
        } catch {
            complete(error: "The microphone could not start. Check System Settings → Sound → Input and try again.")
            return
        }

        recognition = speech.recognitionTask(with: bufferRequest) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let final = result?.isFinal == true
            DispatchQueue.main.async {
                guard let self, self.session == id else { return }
                if !text.isEmpty && text != self.transcript {
                    self.transcript = text
                    if self.engine != nil {
                        self.silence?.cancel()
                        let pause = DispatchWorkItem { [weak self] in self?.finishListening(id) }
                        self.silence = pause
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.8, execute: pause)
                    }
                }
                if final || error != nil { self.complete() }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in
            self?.finishListening(id)
        }
    }

    private func stopAudio() {
        silence?.cancel()
        silence = nil
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        engine = nil
        request?.endAudio()
        request = nil
    }

    private func finishListening(_ id: UUID) {
        guard session == id else { return }
        guard recognition != nil else { complete(discard: true); return }
        guard engine != nil else { return }
        stopAudio()
        // Give Apple Speech a short window to finalize the last word.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard self?.session == id else { return }
            self?.complete()
        }
    }

    private func complete(error: String? = nil, discard: Bool = false) {
        guard let callback = reply else { return }
        session = nil
        reply = nil
        stopAudio()
        recognition?.cancel()
        recognition = nil
        recognizer = nil
        let text = discard ? "" : transcript
        transcript = ""
        if let error { callback(nil, error) }
        else if text.isEmpty && !discard { callback(nil, "No speech recognized. Check your microphone and connection or type instead.") }
        else { callback(["text": text], nil) }
    }
}
