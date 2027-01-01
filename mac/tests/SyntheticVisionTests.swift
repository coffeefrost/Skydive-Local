import Foundation
import CoreGraphics
import CoreText
import Vision
import ImageIO

@main struct SyntheticVisionTests {
    static func image(_ labels: [(String, CGFloat, CGFloat)]) -> CGImage {
        let context = CGContext(data:nil,width:1000,height:600,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(gray:1,alpha:1))
        context.fill(CGRect(x:0,y:0,width:1000,height:600))
        for (text,x,y) in labels {
            let attr = [
                kCTFontAttributeName as String:CTFontCreateWithName("Helvetica-Bold" as CFString,58,nil),
                kCTForegroundColorAttributeName as String:CGColor(gray:0,alpha:1)
            ] as [String:Any]
            let line=CTLineCreateWithAttributedString(NSAttributedString(string:text,attributes:Dictionary(uniqueKeysWithValues:attr.map{(NSAttributedString.Key($0.key),$0.value)})))
            context.textPosition=CGPoint(x:x,y:y)
            CTLineDraw(line,context)
        }
        return context.makeImage()!
    }
    static func main() {
        let start=ProcessInfo.processInfo.systemUptime
        let target=LocalGrounding.find(target:"SEARCH",in:image([("SEARCH",120,310),("OPTIONS",600,120)]))
        guard let point=target else { print("FAIL: no high-confidence exact match"); Foundation.exit(1) }
        precondition((0.1...0.4).contains(point.x) && (0.35...0.55).contains(point.y))
        print("Synthetic visible target normalized point: \(point.x), \(point.y); elapsed \(ProcessInfo.processInfo.systemUptime-start) seconds")
        precondition(LocalGrounding.find(target:"SEARCH",in:image([("SEARCH",120,310),("SEARCH",600,120)])) == nil)
        precondition(LocalGrounding.find(target:"MISSING",in:image([("SEARCH",120,310)])) == nil)
        print("PASS: actual Apple Vision on synthetic image: unique, duplicate and absent cases")
    }
}

