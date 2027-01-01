import Foundation
import CoreGraphics
import CoreText

// Offscreen synthetic text only. This benchmark exercises Apple Vision's
// actual recognition and reports duration; it cannot prove live UI grounding,
// screen capture, microphone or cursor behavior.
@main struct SyntheticGroundingBenchmark {
    struct TestCase {
        let name: String
        let width: Int
        let height: Int
        let labels: [(String, CGFloat, CGFloat)]
        let target: String
        let expected: Bool
    }

    static func image(_ item: TestCase) -> CGImage {
        let context = CGContext(data: nil, width: item.width, height: item.height,
                                bitsPerComponent: 8, bytesPerRow: 0,
                                space: CGColorSpaceCreateDeviceRGB(),
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: item.width, height: item.height))
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 44, nil)
        for (text, x, y) in item.labels {
            let attributes: [NSAttributedString.Key: Any] = [
                NSAttributedString.Key(kCTFontAttributeName as String): font,
                NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0, alpha: 1)
            ]
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
            context.textPosition = CGPoint(x: x, y: y)
            CTLineDraw(line, context)
        }
        return context.makeImage()!
    }

    static func main() {
        let samples = [
            TestCase(name: "unique-small", width: 1000, height: 600, labels: [("SEARCH", 120, 310), ("OPTIONS", 600, 120)], target: "SEARCH", expected: true),
            TestCase(name: "unique-wide", width: 1600, height: 900, labels: [("SEARCH", 170, 650), ("OPTIONS", 950, 220), ("CANCEL", 1020, 600)], target: "SEARCH", expected: true),
            TestCase(name: "duplicate-wide", width: 1600, height: 900, labels: [("SEARCH", 170, 650), ("SEARCH", 950, 220)], target: "SEARCH", expected: false),
            TestCase(name: "absent-wide", width: 1600, height: 900, labels: [("SEARCH", 170, 650), ("OPTIONS", 950, 220)], target: "MISSING", expected: false),
            TestCase(name: "unique-repeat", width: 1600, height: 900, labels: [("SEARCH", 170, 650), ("OPTIONS", 950, 220)], target: "SEARCH", expected: true)
        ]
        var passed = 0
        var times = [Double]()
        for sample in samples {
            let pixels = image(sample)
            let begin = ProcessInfo.processInfo.systemUptime
            let point = LocalGrounding.find(target: sample.target, in: pixels)
            let elapsed = ProcessInfo.processInfo.systemUptime - begin
            times.append(elapsed)
            let resultCorrect = (point != nil) == sample.expected
            let geometryCorrect = point.map { $0.x.isFinite && $0.y.isFinite &&
                (0.1...0.4).contains($0.x) && (0.15...0.6).contains($0.y) } ?? !sample.expected
            if resultCorrect && geometryCorrect { passed += 1 }
            print(String(format: "%@ | %dx%d | %.3fs | %@ | %@", sample.name, sample.width, sample.height, elapsed,
                         (point == nil ? "refused" : "pointed"), (resultCorrect && geometryCorrect ? "PASS" : "FAIL")))
        }
        let median = times.sorted()[times.count / 2]
        print(String(format: "Synthetic cases %d/%d; median %.3fs, max %.3fs; over 3.5s timebox %d/%d",
                     passed, samples.count, median, times.max() ?? 0, times.filter{$0 > 3.5}.count, times.count))
        if passed != samples.count { Foundation.exit(1) }
    }
}
