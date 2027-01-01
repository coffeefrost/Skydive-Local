import Foundation

// Synthetic geometry/uniqueness tests, not a real AX integration test:
// swiftc mac/LocalGrounding.swift mac/AccessibleGrounding.swift mac/tests/AccessibleGroundingTests.swift -o /tmp/skydive-ax-tests && /tmp/skydive-ax-tests
@main struct AccessibleGroundingTests {
    static func main() {
        typealias G = AccessibleGrounding
        let display = CGRect(x: -1200, y: -50, width: 1200, height: 800)
        let window = CGRect(x: -1100, y: 0, width: 900, height: 700)
        let label = CGRect(x: -850, y: 150, width: 100, height: 40)
        let first = G.Candidate(labels: ["Save As", "Save As"], bounds: label)
        let point = G.select(target: "  SAVE   AS  ", candidates: [first], window: window, display: display)
        precondition(point != nil && abs(point!.x - 1.0/3.0) < 1e-9 && abs(point!.y - 0.275) < 1e-9)
        precondition(G.select(target: "Save", candidates: [first], window: window, display: display) == nil)
        let second = G.Candidate(labels: ["Save As"], bounds: CGRect(x: -500, y: 150, width: 100, height: 40))
        precondition(G.select(target: "Save As", candidates: [first,second], window: window, display: display) == nil)
        let offscreen = G.Candidate(labels: ["Save As"], bounds: CGRect(x: 10, y: 35, width: 100, height: 40))
        precondition(G.select(target: "Save As", candidates: [first,offscreen], window: window, display: display) == point)
        let clipped = G.Candidate(labels: ["Save As"], bounds: CGRect(x: -1205, y: 150, width: 150, height: 40))
        precondition(G.select(target: "Save As", candidates: [clipped], window: window, display: display) == nil)
        precondition(G.select(target: "Save As", candidates: [first,clipped], window: window, display: display) == nil)
        precondition(G.normalized(CGRect(x: CGFloat.nan, y: 10, width: 20, height: 20), window: window, display: display) == nil)
        precondition(G.normalized(CGRect(x: -900, y: 150, width: 1, height: 20), window: window, display: display) == nil)
        precondition(G.normalized(label, window: .zero, display: display) == nil)
        precondition(G.select(target: "Save\nAs", candidates: [first], window: window, display: display) == nil)
        precondition(G.select(target: "Save As...", candidates: [first], window: window, display: display) == nil)
        precondition(G.select(target: "", candidates: [first], window: window, display: display) == nil)
        precondition(G.select(target: "Save As", candidates: Array(repeating: first, count: 221), window: window, display: display) == nil)
        precondition(G.labels(role: "AXButton", subrole: nil, title: "Save", description: nil) == ["Save"])
        precondition(G.labels(role: "AXSearchField", subrole: nil, title: nil, description: "Search") == ["Search"])
        precondition(G.labels(role: "AXTextField", subrole: "AXSecureTextField", title: "Password", description: "Secret") == [])
        precondition(G.labels(role: "AXTextField", subrole: "AXPasswordField", title: "Password", description: "Secret") == [])
        precondition(G.labels(role: "AXStaticText", subrole: nil, title: "Content", description: nil) == [])
        precondition(G.labels(role: "AXTextArea", subrole: nil, title: "Content", description: nil) == [])
        precondition(G.labels(role: "AXWebArea", subrole: nil, title: "Content", description: nil) == [])
        precondition(G.mayReadLabels(role: "AXButton", subrole: nil))
        precondition(!G.mayReadLabels(role: "AXTextField", subrole: "AXSecureTextField"))
        precondition(!G.mayReadLabels(role: "AXWebArea", subrole: nil))
        print("PASS: 23 AX geometry, uniqueness and label-policy fixtures")
    }
}
