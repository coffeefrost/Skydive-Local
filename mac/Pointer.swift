import AppKit
import ApplicationServices

private final class VoiceGrid: NSView {
    override var isFlipped: Bool { true }
    var area = CGRect.zero
    var columns=8, rows=6
    override func draw(_ dirtyRect: NSRect) {
        NSColor.black.withAlphaComponent(0.13).setFill()
        bounds.fill()
        let font = NSFont.monospacedDigitSystemFont(ofSize:area.width > 300 ? 15:12,weight:.bold)
        let style:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:NSColor.white]
        for r in 0..<rows {
            for c in 0..<columns {
                let w = area.width / CGFloat(columns)
                let h = area.height / CGFloat(rows)
                let box=CGRect(x:area.minX+CGFloat(c)*w,y:area.minY+CGFloat(r)*h,width:w,height:h)
                NSColor.white.withAlphaComponent(0.9).setStroke()
                let path=NSBezierPath(rect:box);path.lineWidth=1;path.stroke()
                let label=String(1+r*columns+c) as NSString
                let size=label.size(withAttributes:style)
                let x=box.midX-size.width/2, y=box.midY-size.height/2
                NSColor(calibratedRed:0.06,green:0.27,blue:0.72,alpha:0.95).setFill()
                NSBezierPath(roundedRect:NSRect(x:x-5,y:y-2,width:size.width+10,height:size.height+4),xRadius:5,yRadius:5).fill()
                label.draw(at:NSPoint(x:x,y:y),withAttributes:style)
            }
        }
    }
}

@MainActor final class Pointer {
    private var panel:NSPanel?
    private var area=CGRect.zero
    private var columns=8,rows=6
    private var depth=0
    private var requested=false
    func clear(){
        panel?.orderOut(nil)
        panel=nil
        area = .zero
        depth=0
    }
    func hasAccess(_ prompt:Bool=false)->Bool {
        if AXIsProcessTrusted() {return true}
        if prompt && !requested {
            requested=true
            let key=kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
            _=AXIsProcessTrustedWithOptions([key:true] as CFDictionary)
        }
        return false
    }
    private func grid(_ target:CGRect) {
        guard let display=NSScreen.screens.first else{return}
        let p=panel ?? NSPanel(contentRect:display.frame,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        p.setFrame(display.frame,display:true)
        p.backgroundColor = .clear
        p.isOpaque=false
        p.hasShadow=false
        p.hidesOnDeactivate=false
        p.level = .statusBar
        p.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
        p.ignoresMouseEvents=true
        area=target
        columns=depth==0 ? 8:3
        rows=depth==0 ? 6:3
        let view=VoiceGrid(frame:NSRect(origin:.zero,size:display.frame.size))
        view.area=target;view.rows=rows;view.columns=columns
        p.contentView=view
        panel=p
        p.orderFrontRegardless()
    }
    private func cell(_ n:Int)->CGRect?{
        guard panel != nil,n>0,n<=rows*columns else{return nil}
        let w=area.width/CGFloat(columns),h=area.height/CGFloat(rows)
        return CGRect(x:area.minX+CGFloat((n-1)%columns)*w,y:area.minY+CGFloat((n-1)/columns)*h,width:w,height:h)
    }
    private func move(_ p:CGPoint){
        CGWarpMouseCursorPosition(p)
        CGAssociateMouseAndMouseCursorPosition(1)
        let event=CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:p,mouseButton:.left)
        event?.flags=[]
        event?.post(tap:.cghidEventTap)
    }
    private func attr(_ item:AXUIElement,_ key:String)->CFTypeRef?{
        var value:CFTypeRef?
        guard AXUIElementCopyAttributeValue(item,key as CFString,&value) == .success else{return nil}
        return value
    }
    private func insert(_ text:String)->Bool {
        let allowed=["com.apple.TextEdit","com.apple.Notes","com.apple.Stickies","com.apple.iWork.Pages","com.microsoft.Word","com.apple.mail","com.apple.reminders"]
        guard !text.isEmpty,text.count<=400,!text.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)}),
              let target=NSWorkspace.shared.frontmostApplication,allowed.contains(target.bundleIdentifier ?? "") else{return false}
        let root=AXUIElementCreateApplication(target.processIdentifier)
        AXUIElementSetMessagingTimeout(root,0.5)
        guard let v=attr(root,kAXFocusedUIElementAttribute),CFGetTypeID(v)==AXUIElementGetTypeID() else{return false}
        let field=v as! AXUIElement
        guard let role=attr(field,kAXRoleAttribute) as? String,[kAXTextAreaRole,kAXTextFieldRole].contains(role),
              (attr(field,kAXSubroleAttribute) as? String ?? "").isEmpty,
              let value=attr(field,kAXSelectedTextRangeAttribute), CFGetTypeID(value)==AXValueGetTypeID() else{return false}
        var range=CFRange()
        guard AXValueGetValue(value as! AXValue,.cfRange,&range), range.length==0,
              target==NSWorkspace.shared.frontmostApplication else{return false}
        return AXUIElementSetAttributeValue(field,kAXSelectedTextAttribute as CFString,text as CFString) == .success
    }
    func handle(_ body:[String:Any],reply:(Any?,String?)->Void) {
        let kind=body["kind"] as? String ?? ""
        let bounds=CGDisplayBounds(CGMainDisplayID())
        func result(_ message:String){reply(["message":message],nil)}
        if kind=="hideGrid" {clear();result("Grid hidden.");return}
        if kind=="grid" {clear();grid(bounds);result("Grid ready. Say zoom or click and a number.");return}
        var point=CGEvent(source:nil)?.location ?? CGPoint(x:bounds.midX,y:bounds.midY)
        if let n=body["cell"] as? Int {
            guard let box=cell(n) else{reply(nil,"Say show grid first, then choose a visible number.");return}
            if kind=="zoom" {
                guard depth<2,box.width>=68,box.height>=60 else{reply(nil,"Use move to or click and a number.");return}
                depth+=1;grid(box);result("Zoomed into cell \(n).");return
            }
            point=CGPoint(x:box.midX,y:box.midY)
        }
        guard hasAccess(true) else {reply(nil,"Allow Skydive Local in System Settings → Privacy & Security → Accessibility for cursor control.");return}
        switch kind {
        case "move","center","point":
            if kind=="center"{point=CGPoint(x:bounds.midX,y:bounds.midY)}
            if kind=="point" {
                guard let x=body["x"] as? Double,let y=body["y"] as? Double,
                      (0...1).contains(x),(0...1).contains(y) else {reply(nil,"No clear target.");return}
                point=CGPoint(x:bounds.width*x,y:bounds.height*y)
            }
            let dx=CGFloat(max(-2000,min(2000,body["dx"] as? Int ?? 0)))
            let dy=CGFloat(max(-2000,min(2000,body["dy"] as? Int ?? 0)))
            point.x=max(1,min(bounds.maxX-2,point.x+dx))
            point.y=max(1,min(bounds.maxY-2,point.y+dy))
            clear();move(point);result("Moved to \(Int(point.x)), \(Int(point.y)).")
        case "click","double","right":
            if panel != nil && body["cell"] == nil {reply(nil,"Say click and the grid number or hide grid.");return}
            clear()
            if body["cell"] != nil {move(point)}
            let right=kind=="right"
            for count in 1...(kind=="double" ? 2:1) {
                for down in [true,false] {
                    let type:CGEventType=right ? (down ? .rightMouseDown:.rightMouseUp):(down ? .leftMouseDown:.leftMouseUp)
                    guard let event=CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:point,mouseButton:right ? .right:.left) else {reply(nil,"Click unavailable.");return}
                    event.flags=[]
                    event.setIntegerValueField(.mouseEventClickState,value:Int64(count))
                    event.post(tap:.cghidEventTap)
                }
            }
            result(kind=="click" ? "Clicked.":kind=="right" ? "Right clicked.":"Double clicked.")
        case "scroll":
            let amount=Int32(max(-25,min(25,body["lines"] as? Int ?? 0)))
            let event=CGEvent(scrollWheelEvent2Source:nil,units:.line,wheelCount:1,wheel1:amount,wheel2:0,wheel3:0)
            event?.location=point;event?.flags=[];event?.post(tap:.cghidEventTap)
            result("Scrolled \(amount<0 ? "down":"up").")
        case "type":
            if insert(body["text"] as? String ?? "") {result("Inserted text.")}
            else {reply(nil,"Place the cursor in a supported text field, such as Notes or TextEdit, with no text selected.")}
        default:reply(nil,"Unknown pointer action.")
        }
    }
}
