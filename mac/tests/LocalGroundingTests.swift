import Foundation

// Compile on Mac or Linux with:
// swiftc mac/LocalGrounding.swift mac/tests/LocalGroundingTests.swift -o /tmp/skydive-grounding-tests && /tmp/skydive-grounding-tests
// These fixtures test the pure selector; they do not imply real OCR/capture validation.
@main struct LocalGroundingTests {
    typealias G = LocalGrounding

    static func main() {
        let bounds = G.Bounds(x: 0.12, y: 0.66, width: 0.24, height: 0.1)
        func obs(_ label: String, _ score: Float = 0.96, _ rect: G.Bounds? = nil,
                 alternatives: [G.Candidate] = []) -> G.Observation {
            G.Observation(candidates: [G.Candidate(text: label, confidence: score)] + alternatives, bounds: rect ?? bounds)
        }
        let value = G.select(target: "  SAVE    AS  ", observations: [obs("Save As"), obs("Cancel")])
        precondition(value != nil && abs(value!.x - 0.24) < 1e-9 && abs(value!.y - 0.29) < 1e-9)
        precondition(G.select(target: "Save", observations: [obs("Save As")]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Save"), obs("Save", 0.4)]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Save", 0.89)]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Save", .nan)]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Save", 1.1)]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Save", 0.96, bounds,
            alternatives: [.init(text: "Safe", confidence: 0.93)])]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Safe", 0.96, bounds,
            alternatives: [.init(text: "Save", confidence: 0.8)])]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Save", 0.96,
            .init(x: 0.95, y: 0.1, width: 0.2, height: 0.1))]) == nil)
        precondition(G.select(target: "Save", observations: [obs("Save", 0.96,
            .init(x: 0.1, y: .nan, width: 0.2, height: 0.1))]) == nil)
        precondition(G.select(target: "", observations: [obs("Save")]) == nil)
        precondition(G.select(target: "Cafe", observations: [obs("Café")]) == nil)
        precondition(G.select(target: "Save As", observations: [obs("Save As...")]) == nil)
        precondition(G.select(target: "Save\nAs", observations: [obs("Save As")]) == nil)
        precondition(G.select(target: "missing", observations: []) == nil)
        print("PASS: 15 conservative text-grounding selector cases")
    }
}
