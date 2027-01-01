import AppKit
import ApplicationServices
import ScreenCaptureKit

private final class GuidePanel: NSPanel {
    override var canBecomeKey: Bool { true }
    var cancel: (() -> Void)?
    override func cancelOperation(_ sender: Any?) { cancel?() }
    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { cancel?() } else { super.keyDown(with: event) }
    }
}

@MainActor
final class Guide: NSObject {
    private struct Surface: Equatable {
        let id: CGWindowID
        let pid: pid_t
        let bounds: CGRect
    }
    private struct Snapshot {
        let token = UUID().uuidString
        let date = Date()
        let display = CGMainDisplayID()
        let bounds = CGDisplayBounds(CGMainDisplayID())
        let pixels = CGDisplayPixelsWide(CGMainDisplayID())
        let pixelsHigh = CGDisplayPixelsHigh(CGMainDisplayID())
        let app: NSRunningApplication
        let surfaces: [Surface]
        var name: String { app.localizedName ?? "Mac app" }
        var current: Bool {
            let age = -date.timeIntervalSinceNow
            return age >= 0 && age < 180 && display == CGMainDisplayID()
                && bounds == CGDisplayBounds(display) && pixels == CGDisplayPixelsWide(display)
                && pixelsHigh == CGDisplayPixelsHigh(display) && !app.isTerminated && NSWorkspace.shared.frontmostApplication == app
        }
    }
    private struct Step {
        let shot: Snapshot
        let point: CGPoint
        let kind: String
        let title: String
        let label: String
        let text: String
    }
    private let window: NSWindow
    private var snapshot: Snapshot?
    private var reply: ((Any?, String?) -> Void)?
    private var operation = UUID()
    private var panel: GuidePanel?
    private var marker: NSPanel?
    private var step: Step?
    private var original: AXUIElement?
    private var insertion: CFIndex?
    private let changed = "The target changed or expired. Capture this screen again."

    init(window: NSWindow) { self.window = window }

    func handle(_ body: [String:Any], reply: @escaping (Any?,String?) -> Void) {
        let op = body["op"] as? String
        if op == "cancel" {
            snapshot = nil
            if self.reply != nil { cancel() }
            reply(["message":"Cancelled."], nil)
            return
        }
        // Bind a live image to the visible app without activating it. Only a
        // fresh, explicit native confirmation can consume this one-use token.
        if op == "liveTarget" {
            guard self.reply == nil, CGPreflightScreenCaptureAccess() else {
                reply([String:String](), nil); return
            }
            let layers = surfaces().filter { $0.pid != ProcessInfo.processInfo.processIdentifier }
            let app = layers.compactMap { NSRunningApplication(processIdentifier:$0.pid) }
                .first(where: { $0.activationPolicy == .regular && !$0.isHidden })
            if let app {
                let shot = Snapshot(app:app, surfaces:layers)
                snapshot = shot
                reply(["app":shot.name, "token":shot.token], nil)
            } else {
                reply([String:String](), nil)
            }
            return
        }
        guard self.reply == nil, window.isKeyWindow, NSApp.isActive else {
            reply(nil, "Bring Skydive Local to the front and finish any pending step.")
            return
        }
        if op == "capture" {
            snapshot = nil
            guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else {
                reply(nil, "Allow Skydive Local in System Settings → Privacy & Security → Screen Recording. Quit and reopen the app, then try again.")
                return
            }
            self.reply = reply
            reveal { [weak self] in self?.capture() }
            return
        }
        guard op == "guide", let shot = snapshot, body["token"] as? String == shot.token else {
            reply(nil, changed)
            return
        }
        let titles = ["point":"Show location", "click":"Click once", "scrollUp":"Scroll up 3 lines",
                      "scrollDown":"Scroll down 3 lines", "type":"Insert text"]
        guard let x = coordinate(body["x"]), let y = coordinate(body["y"]),
              let kind = body["kind"] as? String, let title = titles[kind],
              let label = body["label"] as? String, plain(label, limit: 160),
              body["text"] == nil || body["text"] is NSNull || body["text"] is String else {
            reply(nil,"Invalid step. Choose a point and a supported action.")
            return
        }
        let text = body["text"] as? String ?? ""
        guard kind == "type" ? plain(text, limit: 160) : text.isEmpty else {
            reply(nil,"Only Insert text accepts text. Use a single line of up to 160 characters.")
            return
        }
        if kind != "point" && !AXIsProcessTrusted() {
            let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true]
            _ = AXIsProcessTrustedWithOptions(options as CFDictionary)
            reply(nil,"Enable Skydive Local under System Settings → Privacy & Security → Accessibility to act. You can use Point without this permission.")
            return
        }
        let bounds = shot.bounds
        let point = CGPoint(x: bounds.minX + min(bounds.width - 1, x * bounds.width),
                            y: bounds.minY + min(bounds.height - 1, y * bounds.height))
        let next = Step(shot:shot, point:point, kind:kind, title:title, label:label, text:text)
        self.reply = reply
        snapshot = nil
        reveal { [weak self] in self?.preview(next) }
    }

    private func coordinate(_ value: Any?) -> CGFloat? {
        guard let v = value as? NSNumber, CFGetTypeID(v) != CFBooleanGetTypeID(),
              v.doubleValue.isFinite, (0...1).contains(v.doubleValue) else { return nil }
        return CGFloat(v.doubleValue)
    }

    private func plain(_ value: String, limit: Int) -> Bool {
        !value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && value.utf16.count <= limit &&
        !value.unicodeScalars.contains {
            [.control, .format, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory)
        }
    }

    private func after(_ seconds: Double, _ block: @escaping () -> Void) {
        let id = operation
        DispatchQueue.main.asyncAfter(deadline:.now()+seconds) { [weak self] in
            guard self?.operation == id else { return }
            block()
        }
    }

    private func reveal(_ block: @escaping () -> Void) {
        operation = UUID()
        window.orderOut(nil)
        NSApp.hide(nil)
        after(0.45, block)
        after(40) { [weak self] in self?.finish(nil,"Timed out. No action was taken.") }
    }

    private func surfaces() -> [Surface] {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],
                                                    kCGNullWindowID) as? [[String:Any]] else { return [] }
        return list.compactMap { item -> Surface? in
            guard item[kCGWindowLayer as String] as? Int == 0,
                  let id = item[kCGWindowNumber as String] as? CGWindowID,
                  let pid = item[kCGWindowOwnerPID as String] as? pid_t,
                  let raw = item[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation:raw as CFDictionary) else { return nil }
            return Surface(id:id,pid:pid,bounds:bounds)
        }
    }

    private func capture() {
        guard let app = NSWorkspace.shared.frontmostApplication, app != NSRunningApplication.current,
              CGPreflightScreenCaptureAccess(), !window.isVisible else { finish(nil,changed); return }
        let shot = Snapshot(app:app,surfaces:surfaces())
        if #available(macOS 15.0, *) {
            let ticket = operation
            Task { @MainActor in
                do {
                    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly:true)
                    guard operation == ticket else { return }
                    guard shot.current, let screen = content.displays.first(where: { $0.displayID == shot.display })
                    else { finish(nil,changed); return }
                    let filter = SCContentFilter(display:screen, excludingWindows:[])
                    let config = SCStreamConfiguration()
                    config.width = screen.width
                    config.height = screen.height
                    config.showsCursor = false
                    let image = try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config)
                    if operation == ticket { encode(image, shot) }
                } catch {
                    if operation == ticket { finish(nil,"Could not capture the display. Check Screen Recording permission.") }
                }
            }
        } else {
            guard let image = CGWindowListCreateImage(shot.bounds,.optionOnScreenOnly,kCGNullWindowID,[]) else {
                finish(nil,"Could not capture the display. Check Screen Recording permission.")
                return
            }
            encode(image, shot)
        }
    }

    private func encode(_ image: CGImage, _ shot: Snapshot) {
        let ratio = min(1.0,1700.0 / Double(max(image.width,image.height)))
        let w = Int((Double(image.width)*ratio).rounded())
        let h = Int((Double(image.height)*ratio).rounded())
        guard let ctx = CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:0,
                                  space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)
        else { finish(nil,"Could not resize the screenshot."); return }
        ctx.interpolationQuality = .high
        ctx.draw(image,in:CGRect(x:0,y:0,width:w,height:h))
        guard shot.current, let resized = ctx.makeImage(),
              let data = NSBitmapImageRep(cgImage:resized).representation(using:.jpeg,properties:[.compressionFactor:0.80])
        else { finish(nil,changed); return }
        snapshot = shot
        finish(["image":"data:image/jpeg;base64,"+data.base64EncodedString(),"token":shot.token,"app":shot.name],nil)
    }

    private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element,name as CFString,&value) == .success else { return nil }
        return value
    }

    // A real action must hit the same front window, PID and accessible UI element.
    private func target(_ s: Step) -> AXUIElement? {
        let pid = s.shot.app.processIdentifier
        guard AXIsProcessTrusted(), s.shot.current,
              let prior = s.shot.surfaces.first(where: { $0.bounds.contains(s.point) }),
              prior.pid == pid, prior == surfaces().first(where: { $0.bounds.contains(s.point) })
        else { return nil }
        var element: AXUIElement?
        var owner: pid_t = 0
        let ax = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(ax,0.5)
        guard AXUIElementCopyElementAtPosition(ax,Float(s.point.x),Float(s.point.y),&element) == .success,
              let hit = element, AXUIElementGetPid(hit,&owner) == .success, owner == pid else { return nil }
        if s.kind != "type" { return hit }

        // Use a narrow allowlist of native editors. No keystrokes, clipboard, or selection replacement.
        let editors = ["com.apple.TextEdit","com.apple.Notes","com.apple.Stickies","com.apple.iWork.Pages",
                       "com.microsoft.Word","com.apple.mail","com.apple.reminders"]
        var writable = DarwinBoolean(false)
        guard editors.contains(s.shot.app.bundleIdentifier ?? ""),
              let focused = attribute(ax,kAXFocusedUIElementAttribute), CFEqual(focused,hit),
              attribute(hit,kAXFocusedAttribute) as? Bool == true,
              attribute(hit,kAXEnabledAttribute) as? Bool == true,
              let role = attribute(hit,kAXRoleAttribute) as? String,
              role == kAXTextFieldRole || role == kAXTextAreaRole,
              (attribute(hit,kAXSubroleAttribute) as? String ?? "").isEmpty,
              AXUIElementIsAttributeSettable(hit,kAXSelectedTextAttribute as CFString,&writable) == .success,
              writable.boolValue, let value = attribute(hit,kAXSelectedTextRangeAttribute),
              CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        var range = CFRange()
        guard AXValueGetValue(value as! AXValue,.cfRange,&range),
              range.length == 0, range.location >= 0,
              insertion == nil || insertion == range.location else { return nil }
        insertion = range.location
        return hit
    }

    private func preview(_ s: Step) {
        NSApp.unhideWithoutActivation()
        guard s.shot.current, !window.isVisible, let screen = NSScreen.screens.first(where:{
                  ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == s.shot.display
              }), screen.frame.size == s.shot.bounds.size else { finish(nil,changed); return }
        if s.kind != "point" {
            guard let hit = target(s) else {
                finish(nil,s.kind == "type"
                       ? "Choose a focused, empty selection in an ordinary text field in TextEdit, Notes, Stickies, Pages, Word, Mail or Reminders."
                       : "Could not verify the control under this point. Capture again or use Point.")
                return
            }
            original = hit
        }
        step = s
        let p = NSPoint(x:screen.frame.minX + s.point.x - s.shot.bounds.minX,
                        y:screen.frame.maxY - (s.point.y - s.shot.bounds.minY))
        let dot = NSPanel(contentRect:NSRect(x:p.x-21,y:p.y-21,width:42,height:42),
                          styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        dot.ignoresMouseEvents = true
        dot.hidesOnDeactivate = false
        dot.backgroundColor = .clear
        dot.isOpaque = false
        dot.level = .floating
        dot.hasShadow = false
        let ring = NSView(frame:NSRect(x:1,y:1,width:40,height:40))
        ring.wantsLayer = true
        ring.layer?.cornerRadius = 20
        ring.layer?.borderWidth = 4
        ring.layer?.borderColor = NSColor.systemRed.cgColor
        ring.layer?.backgroundColor = NSColor.systemRed.withAlphaComponent(0.12).cgColor
        dot.contentView?.addSubview(ring)
        let center = NSView(frame:NSRect(x:18,y:18,width:6,height:6))
        center.wantsLayer = true
        center.layer?.cornerRadius = 3
        center.layer?.backgroundColor = NSColor.systemRed.cgColor
        dot.contentView?.addSubview(center)
        marker = dot
        dot.orderFrontRegardless()

        let area = screen.visibleFrame.insetBy(dx:18,dy:18)
        let width: CGFloat = min(426,area.width)
        let title = NSTextField(wrappingLabelWithString:"\(s.title) · \(s.shot.name) · (\(Int(s.point.x)), \(Int(s.point.y)))")
        title.font = .boldSystemFont(ofSize:15)
        let info = NSTextField(wrappingLabelWithString:s.kind == "type" ? "Insert exactly “\(s.text)”" : s.label)
        info.font = s.kind == "type" ? .monospacedSystemFont(ofSize:14,weight:.regular) : .systemFont(ofSize:14)
        let foot = NSTextField(labelWithString:"Esc to cancel  ·  Expires in 30 seconds")
        foot.textColor = .secondaryLabelColor
        foot.font = .systemFont(ofSize:12)
        foot.sizeToFit()
        foot.setFrameOrigin(NSPoint(x:18,y:57))
        var y: CGFloat = 82
        for field in [info,title] {
            let height = field.cell?.cellSize(forBounds:NSRect(x:0,y:0,width:width-36,height:900)).height ?? 22
            field.frame = NSRect(x:18,y:y,width:width-36,height:ceil(height)+4)
            y += field.frame.height + 8
        }
        let h = y + 7
        let x0 = p.x > area.midX ? area.minX : area.maxX-width
        let y0 = p.y > area.midY ? area.minY : area.maxY-h-32
        let box = GuidePanel(contentRect:NSRect(x:x0,y:y0,width:width,height:h),
                             styleMask:[.nonactivatingPanel,.titled],backing:.buffered,defer:false)
        guard area.contains(box.frame.insetBy(dx:1,dy:1)), !box.frame.intersects(dot.frame) else {
            finish(nil,"The display is too small for the preview."); return
        }
        box.title = "Skydive Local"
        box.isMovable = false
        box.hidesOnDeactivate = false
        box.level = .floating
        box.cancel = { [weak self] in self?.cancel() }
        let no = NSButton(title:"Cancel",target:self,action:#selector(cancel))
        no.keyEquivalent = "\u{1b}"
        no.sizeToFit()
        no.setFrameOrigin(NSPoint(x:12,y:12))
        let yes = NSButton(title:s.kind == "point" ? "Done" : s.title,target:self,action:#selector(approve))
        yes.sizeToFit()
        yes.setFrameOrigin(NSPoint(x:width-12-yes.frame.width,y:12))
        for item in [title,info,foot,no,yes] as [NSView] { box.contentView?.addSubview(item) }
        panel = box
        box.makeKeyAndOrderFront(nil)
        after(30) { [weak self] in self?.cancel() }
    }

    @objc private func cancel() { finish(["message":"Cancelled. No action was taken."],nil) }

    @objc private func approve() {
        guard let s = step, panel?.isKeyWindow == true else { return }
        dismiss()
        if s.kind == "point" { finish(["message":"Showed the location in \(s.shot.name)."],nil); return }
        after(0.12) { [weak self] in self?.performStep(s) }
    }

    private func performStep(_ s: Step) {
        guard let original, let current = target(s), CFEqual(original,current), s.shot.current else {
            finish(nil,changed); return
        }
        let pid = s.shot.app.processIdentifier
        switch s.kind {
        case "type":
            guard AXUIElementSetAttributeValue(current,kAXSelectedTextAttribute as CFString,s.text as CFString) == .success
            else { finish(nil,"The field did not accept the text."); return }
        case "click":
            guard let down = CGEvent(mouseEventSource:nil,mouseType:.leftMouseDown,mouseCursorPosition:s.point,mouseButton:.left),
                  let up = CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:s.point,mouseButton:.left)
            else { finish(nil,"Unable to prepare the click."); return }
            for event in [down,up] {
                event.flags = []
                event.setIntegerValueField(.mouseEventClickState,value:1)
                event.postToPid(pid)
            }
        case "scrollUp","scrollDown":
            guard let event = CGEvent(scrollWheelEvent2Source:nil,units:.line,wheelCount:1,
                                      wheel1:s.kind == "scrollUp" ? 3 : -3,wheel2:0,wheel3:0)
            else { finish(nil,"Unable to prepare the scroll."); return }
            event.location = s.point
            event.flags = []
            event.postToPid(pid)
        default: finish(nil,changed); return
        }
        finish(["message":"Sent “\(s.title)” to \(s.shot.name). Capture again to check the result."],nil)
    }

    private func dismiss() {
        panel?.orderOut(nil)
        marker?.orderOut(nil)
        marker = nil
        panel = nil
        step = nil
    }

    private func finish(_ value: Any?, _ error: String?) {
        operation = UUID()
        dismiss()
        original = nil
        insertion = nil
        let done = reply
        reply = nil
        NSApp.unhide(nil)
        NSApp.activate(ignoringOtherApps:true)
        window.makeKeyAndOrderFront(nil)
        done?(value,error)
    }
}
