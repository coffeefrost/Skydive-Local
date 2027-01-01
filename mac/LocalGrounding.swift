import Foundation
#if canImport(Vision) && canImport(CoreGraphics)
import Vision
import CoreGraphics
import ImageIO
#endif

/// Optional local-only, conservative text grounding. The caller must first obtain
/// a user-authorized fresh frame, then check its session/target/freshness before
/// moving the cursor. OCR text is never interpreted as an instruction.
enum LocalGrounding {
    struct Point: Equatable {
        let x: Double
        let y: Double
    }

    /// Vision's observation rectangles are normalized with a bottom-left origin.
    struct Bounds {
        let x: Double
        let y: Double
        let width: Double
        let height: Double

        var point: Point? {
            guard [x, y, width, height].allSatisfy({ $0.isFinite }),
                  x >= 0, y >= 0, width > 0.0001, height > 0.0001,
                  x + width <= 1, y + height <= 1 else { return nil }
            return Point(x: x + width / 2, y: 1 - (y + height / 2))
        }
    }

    struct Candidate {
        let text: String
        let confidence: Float
    }

    struct Observation {
        /// Candidates in OCR rank order. Only the top candidate may provide a point.
        let candidates: [Candidate]
        let bounds: Bounds
    }

    /// Match a complete label, never a substring, fuzzy target, or instruction.
    /// Case and whitespace are normalized; punctuation and accents remain significant.
    private static func label(_ text: String) -> String? {
        guard !text.isEmpty, text.utf8.count <= 256,
              !text.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else { return nil }
        let canonical = text.precomposedStringWithCanonicalMapping
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
            .folding(options: [.caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        return canonical.isEmpty ? nil : canonical
    }

    /// Pure selector shared by the native OCR path and its synthetic tests.
    /// Any duplicate observation, even a low-confidence possible match, or any
    /// competing high-confidence recognition makes the result ambiguous.
    static func select(target: String, observations: [Observation]) -> Point? {
        guard let expected = label(target), observations.count <= 400 else { return nil }
        let matches = observations.filter { observation in
            observation.candidates.contains { label($0.text) == expected }
        }
        guard matches.count == 1, let observation = matches.first,
              let top = observation.candidates.first,
              label(top.text) == expected,
              top.confidence.isFinite, top.confidence >= 0.90, top.confidence <= 1,
              let point = observation.bounds.point else { return nil }
        let uncertain = observation.candidates.dropFirst().contains { alternative in
            label(alternative.text) != expected &&
                (!alternative.confidence.isFinite || alternative.confidence >= top.confidence - 0.05)
        }
        return uncertain ? nil : point
    }

#if canImport(Vision) && canImport(CoreGraphics)
    /// Synchronous OCR on a pre-existing image. Run off the UI actor; this code
    /// neither acquires the screen nor sends data to any service.
    static func find(target: String, in image: CGImage) -> Point? {
        guard label(target) != nil,
              image.width > 0, image.height > 0,
              image.width <= 4096, image.height <= 4096,
              image.width * image.height <= 10_000_000 else { return nil }
        let request = VNRecognizeTextRequest()
        // Intel macOS Vision fast mode can emit low confidence for even clear text.
        // Keep the selector conservative and give the more accurate model a bounded opportunity.
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        request.recognitionLanguages = ["en-US"]
        request.minimumTextHeight = 0.01
        do {
            try VNImageRequestHandler(cgImage: image, orientation: .up, options: [:]).perform([request])
            guard let observations = request.results, observations.count <= 400 else { return nil }
            let values = observations.map { observation -> Observation in
                let rect = observation.boundingBox
                return Observation(
                    candidates: observation.topCandidates(3).map {
                        Candidate(text: $0.string, confidence: $0.confidence)
                    },
                    bounds: Bounds(x: Double(rect.minX), y: Double(rect.minY),
                                   width: Double(rect.width), height: Double(rect.height)))
            }
            return select(target: target, observations: values)
        } catch {
            return nil
        }
    }
#endif
}
