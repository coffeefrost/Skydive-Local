import AppKit

// Ask Finder for the icons of the fixed launcher entries on this Mac.
let workspace = NSWorkspace.shared
for value in CommandLine.arguments.dropFirst() {
    let parts = value.split(separator:"=",maxSplits:1).map(String.init)
    let image = workspace.icon(forFile: parts[1])
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:128,pixelsHigh:128,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0) else {continue}
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep:bitmap)
    NSGraphicsContext.current?.imageInterpolation = .high
    image.draw(in:NSRect(x:0,y:0,width:128,height:128))
    NSGraphicsContext.restoreGraphicsState()
    try bitmap.representation(using:.png,properties:[:])?.write(to:URL(fileURLWithPath:"public/mac-"+parts[0]+".png"))
}
