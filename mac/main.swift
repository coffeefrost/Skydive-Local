import AppKit
@preconcurrency import WebKit
import UniformTypeIdentifiers

private let appName = "Skydive Local"
private let localURL = URL(string: "http://127.0.0.1:48321/")!

@MainActor
final class Launcher: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandlerWithReply, NSWindowDelegate {
    private let live = LiveScreen()
    private let voice = VoiceStream()
    private let pointer = Pointer()
    private var screenActive=false
    private var voiceID=""
    private var pointArm: (at: TimeInterval, label: String)?
    private func updateButton() {
        if screenActive || voice.running {showStop()} else {hideStop()}
    }
    private func clearPoint() {
        pointArm = nil
        live.cancelPoint()
        pointer.cancelVisual()
    }
    // Independent native check: page JS cannot arm cursor motion simply by
    // calling a bridge method. Require a finalized phrase from the live mic.
    // Mirror server/point-intent.mjs; keep this intentionally point-only.
    private func spokenPointLabel(_ raw: String) -> String? {
        guard (3...512).contains(raw.utf16.count),
              raw.range(of:#"[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]"#,options:.regularExpression) == nil else {return nil}
        let options: String.CompareOptions = [.regularExpression,.caseInsensitive]
        let request = raw.trimmingCharacters(in:.whitespacesAndNewlines)
            .replacingOccurrences(of:#"^(?:hey\s+)?sky\s*dive(?:\s*[,!:])?\s+"#,with:"",options:options)
            .replacingOccurrences(of:#"^(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?"#,with:"",options:options)
            .replacingOccurrences(of:#"[.!?]+$"#,with:"",options:options)
            .replacingOccurrences(of:#"\s+please$"#,with:"",options:options)
            .trimmingCharacters(in:.whitespacesAndNewlines)
        let forms = [
            #"^point\s+(?:at|to)\s+(.+)$"#,
            #"^move\s+(?:(?:the|my)\s+)?(?:cursor|mouse|pointer)\s+(?:to|over|onto)\s+(.+)$"#,
            #"^put\s+(?:(?:the|my)\s+)?(?:cursor|mouse|pointer)\s+(?:on|over|onto)\s+(.+)$"#,
            #"^hover\s+(?:over|on)\s+(.+)$"#,
            #"^show\s+me\s+where\s+(.+)\s+(?:is|are)$"#
        ]
        for form in forms {
            guard let expression = try? NSRegularExpression(pattern:form,options:.caseInsensitive),
                  let match = expression.firstMatch(in:request,range:NSRange(request.startIndex...,in:request)),
                  let range = Range(match.range(at:1),in:request) else {continue}
            let target = String(request[range])
            guard target.range(of:#"[\p{L}\p{N}]"#,options:.regularExpression) != nil &&
                target.range(of:#"[;\u2022]|\b(?:and then|then)\b|\band\s+(?:click|type|scroll|open|delete|submit|send|enter|press)\b"#,options:options) == nil else {return nil}
            return target
        }
        return nil
    }
    private func voiceEvent(_ detail:[String:String]){
        if detail["event"] == "phrase" {
            clearPoint()
            if screenActive && live.running, let label = spokenPointLabel(detail["text"] ?? "") {
                pointArm = (ProcessInfo.processInfo.systemUptime,label)
            }
        }
        if detail["event"] == "ended" {clearPoint();pointer.clear();updateButton()}
        var payload=detail
        payload["session"]=voiceID
        browser?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('sky-voice',{detail:payload}))",arguments:["payload":payload],in:nil,in:.page,completionHandler:nil)
    }
    private let dictation = Dictation()
    private lazy var guide = Guide(window:window)
    private var standardFrame:NSRect?
    private var stopButton:NSStatusItem?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard connected, message.webView === browser, message.frameInfo.isMainFrame,
              isLocalPage(message.frameInfo.request.url), isLocalPage(browser.url),
              let body = message.body as? [String:Any], let op = body["op"] as? String else {
            replyHandler(nil,"Invalid request.");return
        }
        switch op {
        case "voiceStart":
            guard !voice.running, let id=body["session"] as? String, !id.isEmpty, id.count <= 128 else {replyHandler(nil,"Already listening or invalid session.");return}
            clearPoint()
            voiceID=id
            voice.emit={ [weak self] detail in self?.voiceEvent(detail) }
            voice.begin { [weak self] value,error in
                self?.updateButton()
                if error == nil, var state = value as? [String:Any] {
                    state["access"] = self?.pointer.hasAccess(false) ?? false
                    replyHandler(state,nil)
                } else {
                    replyHandler(value,error)
                }
            }
        case "voiceStop":
            clearPoint();voice.end();pointer.clear();updateButton()
            replyHandler(["ok":true],nil)
        case "voiceSay","voiceQuiet","voicePointer":
            guard voice.running,body["session"] as? String==voiceID else {replyHandler(nil,"Voice stopped.");return}
            if op=="voicePointer" {clearPoint();pointer.handle(body,reply:replyHandler);return}
            if op=="voiceSay" {voice.say(body["text"] as? String ?? "")} else {voice.quiet()}
            replyHandler(["ok":true],nil)
        case "accessibility":
            replyHandler(["ready":pointer.hasAccess(true)],nil)
        case "accessibilityStatus":
            replyHandler(["ready":pointer.hasAccess(false)],nil)
        case "liveStart","liveStop","liveFrame":
            if op != "liveFrame" {clearPoint()}
            if op == "liveStop" {screenActive=false;updateButton()}
            live.handle(body) { [weak self] value,error in
                if let self {
                    self.screenActive = self.live.running
                    self.updateButton()
                }
                replyHandler(value,error)
            }
        case "liveSnapshot","livePointTarget":
            guard screenActive, live.running, voice.running, body["session"] as? String == voiceID else {
                replyHandler(nil,"Live voice or screen sharing stopped.");return
            }
            let label = pointArm.flatMap { ProcessInfo.processInfo.systemUptime - $0.at <= 15 ? $0.label : nil }
            pointArm = nil
            live.snapshot(voiceID:voiceID,pointLabel:label,reply:replyHandler)
        case "livePoint":
            guard screenActive, live.running, voice.running, body["session"] as? String == voiceID else {
                replyHandler(nil,"Live voice or screen sharing stopped.");return
            }
            guard pointer.hasAccess(false) else {
                if let token = body["token"] as? String {live.cancelPoint(token:token)}
                replyHandler(nil,"Enable mouse control for Skydive Local in System Settings → Privacy & Security → Accessibility, then repeat your point request.");return
            }
            guard let target = live.consumePoint(body,voiceID:voiceID) else {
                replyHandler(nil,"The target changed, is covered by a window, or expired. Say your point request again.");return
            }
            let expectedVoice = voiceID
            pointer.visualPoint(target.point,bounds:target.bounds,validate:{ [weak self] in
                guard let self, self.voice.running, self.voiceID == expectedVoice, self.screenActive else {return false}
                return self.live.pointStillValid(target)
            },reply:replyHandler)
        case "livePointCancel":
            if let token = body["token"] as? String {live.cancelPoint(token:token)}
            else if body["token"] == nil {clearPoint()}
            replyHandler(["ok":true],nil)
        case "dictate","endDictation","cancelDictation":dictation.handle(body,reply:replyHandler)
        case "liveTarget":
            guard screenActive, live.running else { replyHandler(nil,"Screen sharing ended.");return }
            guide.handle(body,reply:replyHandler)
        case "capture","guide","cancel":
            clearPoint();guide.handle(body,reply:replyHandler)
        case "compact":
            setCompact(body["enabled"] as? Bool ?? false)
            replyHandler(["ok":true],nil)
        default:replyHandler(nil,"Unknown Mac request.")
        }
    }

    private func showStop() {
        guard stopButton == nil else {return}
        let item = NSStatusBar.system.statusItem(withLength:NSStatusItem.variableLength)
        item.button?.title = "◉ Stop Skydive"
        item.button?.target = self
        item.button?.action = #selector(stopCapture)
        stopButton = item
    }
    private func hideStop() {
        if let item = stopButton {NSStatusBar.system.removeStatusItem(item)}
        stopButton = nil
    }
    private func setCompact(_ on:Bool) {
        if on, standardFrame == nil, let f = window.screen?.visibleFrame {
            standardFrame = window.frame
            window.contentMinSize = NSSize(width:340,height:410)
            window.level = .floating
            window.setFrame(NSRect(x:f.maxX-420,y:f.maxY-min(640,f.height),width:408,height:min(620,f.height-20)),display:true)
        } else if !on, let saved = standardFrame {
            window.level = .normal
            window.contentMinSize = NSSize(width:760,height:520)
            window.setFrame(saved,display:true)
            standardFrame = nil
        }
    }
    @objc private func stopCapture() {
        clearPoint()
        screenActive=false;voice.end();pointer.clear()
        live.stop()
        hideStop()
        dictation.handle(["op":"cancelDictation"]){_,_ in}
        guide.handle(["op":"cancel"]){_,_ in}
        browser?.evaluateJavaScript("window.dispatchEvent(new Event('skydive-stop'))")
    }
    func windowWillClose(_ notification:Notification) {stopCapture();setCompact(false)}
    func windowWillMiniaturize(_ notification:Notification) {stopCapture()}
    func applicationDidHide(_ notification:Notification) {if stopButton != nil {stopCapture()}}

    private let server = Process()
    private let inputPipe = Pipe()
    private var ready = false
    private var stopping = false
    private var window: NSWindow!
    private var browser: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        live.onEnded = { [weak self] reason in
            guard let self else {return}
            self.screenActive = false
            self.clearPoint()
            self.updateButton()
            self.browser?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('sky-screen-ended',{detail:reason}))",arguments:["reason":reason],in:nil,in:.page,completionHandler:nil)
        }
        installMenus()
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1170, height: 820)
        let style: NSWindow.StyleMask = [.titled, .closable, .resizable, .miniaturizable]
        let chrome = NSWindow.frameRect(forContentRect: .zero, styleMask: style).height
        let size = NSSize(width: min(1170, frame.width), height: min(790, frame.height - chrome))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: style,
                          backing: .buffered, defer: false)
        window.title = appName
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 760, height: 520)
        window.center()
        let waiting = NSTextField(labelWithString: "Starting Skydive Local…")
        waiting.textColor = .secondaryLabelColor
        waiting.translatesAutoresizingMaskIntoConstraints = false
        if let view = window.contentView {
            view.addSubview(waiting)
            NSLayoutConstraint.activate([
                waiting.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                waiting.centerYAnchor.constraint(equalTo: view.centerYAnchor)
            ])
        }
        showWindow()
        startServer()
    }

    private func installMenus() {
        let bar = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let root = NSMenuItem()
            let submenu = NSMenu(title: title)
            bar.addItem(root)
            root.submenu = submenu
            return submenu
        }
        let app = menu(appName)
        app.addItem(withTitle: "About Skydive Local", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Skydive Local", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Quit Skydive Local", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = menu("Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let view = menu("View")
        view.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r").target = self
        view.addItem(withTitle: "Open in Chrome for Screen Sharing", action: #selector(openInChrome), keyEquivalent: "O").target = self
        let windows = menu("Window")
        windows.addItem(withTitle: "Show Skydive Local", action: #selector(showWindow), keyEquivalent: "1").target = self
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windows.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = bar
    }

    @objc private func showWindow() {
        guard let window else { return }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindow()
        return true
    }

    private func startServer() {
        let candidates = [
            "/Applications/ChatGPT.app/Contents/Resources/node",
            "/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"
        ]
        guard let node = candidates.first(where: FileManager.default.isExecutableFile(atPath:)) else {
            fail("Install the ChatGPT desktop app or Node.js 22 or later, then open Skydive Local again.")
            return
        }
        guard let root = Bundle.main.resourceURL else {
            fail("The app bundle is incomplete. Rebuild Skydive Local.")
            return
        }
        var env = ProcessInfo.processInfo.environment
        env["NODE_OPTIONS"] = nil
        env["NODE_PATH"] = nil
        env["PATH"] = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["SKYDIVE_MAC"] = "1"
        server.environment = env
        server.executableURL = URL(fileURLWithPath: node)
        server.currentDirectoryURL = root
        server.arguments = [root.appendingPathComponent("server/main.mjs").path]
        server.standardInput = inputPipe
        let output = Pipe()
        server.standardOutput = output
        server.standardError = output
        do { try server.run() }
        catch { fail("The local service could not launch. Check the Node.js installation."); return }

        // No probing or reusing the port. Trust only the startup signal from this child.
        DispatchQueue.global(qos: .userInitiated).async { [weak self, server] in
            let reader = output.fileHandleForReading
            var pending = Data()
            var addressInUse = false
            while true {
                let data = reader.availableData
                if data.isEmpty { break }
                pending.append(data)
                while let newline = pending.firstIndex(of: 10) {
                    let line = String(decoding: pending[..<newline], as: UTF8.self)
                    pending.removeSubrange(...newline)
                    if line.contains("EADDRINUSE") { addressInUse = true }
                    if line == "READY" {
                        DispatchQueue.main.async { [weak self] in self?.loadApp() }
                    }
                }
                if pending.count > 16_384 { pending.removeAll() }
            }
            server.waitUntilExit()
            let occupied = addressInUse || server.terminationStatus == 98
            DispatchQueue.main.async { [weak self] in
                self?.fail(occupied
                    ? "Port 48321 is already in use. Quit the other process using this address, then reopen Skydive Local."
                    : "The local service stopped unexpectedly. Reopen Skydive Local to restart it.")
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, !self.ready else { return }
            self.fail("The local service took too long to start. Try reopening Skydive Local.")
        }
    }

    private var connected: Bool { ready && !stopping && server.isRunning }

    private func loadApp() {
        guard !ready, !stopping, server.isRunning else { return }
        ready = true
        let config = WKWebViewConfiguration()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.userContentController.addScriptMessageHandler(self, contentWorld:.page, name:"skydive")
        browser = WKWebView(frame: window.contentView!.bounds, configuration: config)
        browser.navigationDelegate = self
        browser.uiDelegate = self
        window.contentView = browser
        window.makeFirstResponder(browser)
        reload()
    }

    @objc private func reload() {
        guard connected else { return }
        stopCapture()
        setCompact(false)
        browser.load(URLRequest(url: localURL, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    @objc private func openInChrome() {
        guard connected else { return }
        let chrome = URL(fileURLWithPath: "/Applications/Google Chrome.app")
        NSWorkspace.shared.open([localURL], withApplicationAt: chrome, configuration: .init()) { _, error in
            if error != nil {
                DispatchQueue.main.async {
                    let alert = NSAlert()
                    alert.messageText = "Google Chrome could not open."
                    alert.informativeText = "While Skydive Local is running, open \(localURL.absoluteString) in your browser."
                    alert.runModal()
                }
            }
        }
    }

    private func stopServer() {
        clearPoint()
        screenActive=false;voice.end();pointer.clear()
        live.stop()
        stopping = true
        browser?.stopLoading()
        if server.isRunning { server.terminate() }
        try? inputPipe.fileHandleForWriting.close()
    }

    func applicationWillTerminate(_ notification: Notification) {
        if !stopping { stopServer() }
    }

    private func fail(_ detail: String) {
        guard !stopping else { return }
        stopServer()
        window?.orderOut(nil)
        let alert = NSAlert()
        alert.messageText = "Skydive Local could not stay connected."
        alert.informativeText = detail
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    private func isLocalPage(_ url: URL?) -> Bool {
        guard let url, url.user == nil, url.password == nil else { return false }
        return url.scheme == localURL.scheme && url.host == localURL.host && url.port == localURL.port
            && ["/", "/index.html"].contains(url.path)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard connected, let url = action.request.url else { decisionHandler(.cancel); return }
        if action.targetFrame?.isMainFrame == true && isLocalPage(url) {
            decisionHandler(.allow)
            return
        }
        // Local browser-generated exports always show the Mac save panel.
        if action.shouldPerformDownload, action.sourceFrame.isMainFrame,
           url.absoluteString.hasPrefix("blob:" + localURL.absoluteString) {
            decisionHandler(.download)
            return
        }
        let providers = ["chatgpt.com", "gemini.google.com", "claude.ai"]
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           url.scheme == "https", url.user == nil, url.password == nil,
           url.port == nil || url.port == 443, providers.contains(url.host ?? "") {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard connected, frame.isMainFrame, isLocalPage(webView.url) else {
            completionHandler(nil)
            return
        }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.allowedContentTypes = [.png, .jpeg, .webP, .gif]
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.url : nil)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        reload()
    }
}

let application = NSApplication.shared
let launcher = MainActor.assumeIsolated { Launcher() }
application.setActivationPolicy(.regular)
application.delegate = launcher
application.run()
