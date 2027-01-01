import Foundation
#if canImport(ApplicationServices) && canImport(CoreGraphics)
import ApplicationServices
import CoreGraphics
#endif

/// Optional exact-label AX lookup. This has no execution capability: it can
/// return one normalized screen point or nil. The caller must already hold a
/// user-authorized current screen session, must call from its bounded worker,
/// and must revalidate the original frame/token and visible surface before
/// using the result. No Accessibility prompt is generated here.
enum AccessibleGrounding {
    struct Candidate {
        let labels: [String]
        let bounds: CGRect
    }

    private static func canonical(_ text: String) -> String? {
        guard !text.isEmpty, text.utf8.count <= 256,
              !text.unicodeScalars.contains(where: {
                  [.control, .format, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory)
              }) else { return nil }
        let value = text.precomposedStringWithCanonicalMapping
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
            .folding(options: [.caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        return value.isEmpty ? nil : value
    }

    private static func valid(_ rect: CGRect) -> Bool {
        [rect.origin.x, rect.origin.y, rect.size.width, rect.size.height].allSatisfy { $0.isFinite }
            && rect.size.width > 1 && rect.size.height > 1 && !rect.isNull && !rect.isInfinite
    }

    /// Geometry is in AX global screen points (top-left). Reject clipped
    /// labels instead of inventing a coordinate for hidden UI.
    static func normalized(_ bounds: CGRect, window: CGRect, display: CGRect) -> LocalGrounding.Point? {
        guard valid(bounds), valid(window), valid(display),
              window.contains(bounds), display.contains(bounds) else { return nil }
        let x = Double((bounds.midX - display.minX) / display.width)
        let y = Double((bounds.midY - display.minY) / display.height)
        guard x.isFinite, y.isFinite, x > 0, y > 0, x < 1, y < 1 else { return nil }
        return LocalGrounding.Point(x: x, y: y)
    }

    /// Pure matching seam. Every exact duplicate in the traversed visible
    /// tree is considered ambiguous; no partial-text or fuzzy matches.
    static func select(target: String, candidates: [Candidate], window: CGRect,
                       display: CGRect) -> LocalGrounding.Point? {
        guard let expected = canonical(target), candidates.count <= 220 else { return nil }
        let exact = candidates.filter { candidate in
            candidate.labels.contains { canonical($0) == expected }
        }
        guard exact.allSatisfy({ valid($0.bounds) }) else { return nil }
        let matches = exact.filter {
            $0.bounds.intersects(window) && $0.bounds.intersects(display)
        }
        guard matches.count == 1, let match = matches.first else { return nil }
        return normalized(match.bounds, window: window, display: display)
    }

#if canImport(ApplicationServices) && canImport(CoreGraphics)
    private static let maxNodes = 220
    private static let maxDepth = 18
    private static let targetRoles: Set<String> = [
        "AXButton", "AXCheckBox", "AXRadioButton", "AXLink", "AXMenuButton",
        "AXPopUpButton", "AXComboBox", "AXTextField", "AXSearchField",
        "AXTab", "AXDisclosureTriangle", "AXSwitch", "AXStaticText"
    ]

    private final class Budget {
        private let deadline: TimeInterval
        private var failed = false
        init(duration: TimeInterval) { deadline = ProcessInfo.processInfo.systemUptime + duration }
        var remaining: TimeInterval { deadline - ProcessInfo.processInfo.systemUptime }
        var live: Bool { !failed && remaining > 0 }
        func fail() { failed = true }
        /// Per-element IPC cap. Never change the process-wide default timeout.
        func prepare(_ element: AXUIElement) -> Bool {
            let duration = min(0.075, remaining)
            guard live, duration > 0 else { return false }
            guard AXUIElementSetMessagingTimeout(element, Float(duration)) == .success else {
                fail(); return false
            }
            return true
        }
    }

    private static func attribute(_ element: AXUIElement, _ name: String,
                                  budget: Budget) -> CFTypeRef? {
        guard budget.prepare(element) else { return nil }
        var value: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
        if status == .attributeUnsupported || status == .noValue { return nil }
        guard status == .success else { budget.fail(); return nil }
        return value
    }

    private static func elementValue(_ value: CFTypeRef?) -> AXUIElement? {
        guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    private static func frame(_ element: AXUIElement, budget: Budget) -> CGRect? {
        guard let rawPosition = attribute(element, kAXPositionAttribute as String, budget: budget),
              let rawSize = attribute(element, kAXSizeAttribute as String, budget: budget),
              CFGetTypeID(rawPosition) == AXValueGetTypeID(),
              CFGetTypeID(rawSize) == AXValueGetTypeID() else { return nil }
        let p = rawPosition as! AXValue, s = rawSize as! AXValue
        var point = CGPoint.zero
        var size = CGSize.zero
        guard AXValueGetType(p) == .cgPoint, AXValueGetType(s) == .cgSize,
              AXValueGetValue(p, .cgPoint, &point), AXValueGetValue(s, .cgSize, &size) else { return nil }
        let rect = CGRect(origin: point, size: size)
        return valid(rect) ? rect : nil
    }

    private static func children(_ element: AXUIElement, budget: Budget) -> [AXUIElement]? {
        // Prefer ordinary children; prefer visible children only when ordinary
        // children are not exposed. Never trust an incomplete capped traversal.
        for name in [kAXChildrenAttribute as String, kAXVisibleChildrenAttribute as String] {
            guard budget.prepare(element) else { return nil }
            var count: CFIndex = 0
            let status = AXUIElementGetAttributeValueCount(element, name as CFString, &count)
            if status == .attributeUnsupported || status == .noValue { continue }
            guard status == .success, count >= 0, count <= maxNodes else { return nil }
            if count == 0 { return [] }
            guard budget.prepare(element) else { return nil }
            var raw: CFArray?
            guard AXUIElementCopyAttributeValues(element, name as CFString, 0, count, &raw) == .success,
                  let array = raw as? [AXUIElement], array.count == count else { return nil }
            return array
        }
        return []
    }

    private static func focusedPID(_ system: AXUIElement, budget: Budget) -> pid_t? {
        // System-wide AX timeout would globally affect other calls; leave
        // its settings intact. The caller has an independent worker timeout.
        guard budget.live else { return nil }
        var raw: CFTypeRef?
        guard AXUIElementCopyAttributeValue(system, kAXFocusedApplicationAttribute as CFString, &raw) == .success,
              let app = elementValue(raw) else { return nil }
        var pid: pid_t = 0
        guard AXUIElementGetPid(app, &pid) == .success, pid > 0 else { return nil }
        return pid
    }

    /// Exact actionable label in the front focused window only. Query no
    /// AXValue of input/password fields. Do not read files or logs.
    /// Static text value is the accessible visible label; queried locally.
    static func find(target: String, pid: pid_t, displayID: CGDirectDisplayID,
                     displayBounds: CGRect, maxDuration: TimeInterval = 0.65) -> LocalGrounding.Point? {
        guard let expected = canonical(target), pid > 0,
              pid != ProcessInfo.processInfo.processIdentifier,
              maxDuration.isFinite, maxDuration > 0, maxDuration <= 1,
              valid(displayBounds), CGMainDisplayID() == displayID,
              CGDisplayBounds(displayID) == displayBounds, AXIsProcessTrusted() else { return nil }
        let budget = Budget(duration: maxDuration)
        let system = AXUIElementCreateSystemWide()
        guard focusedPID(system, budget: budget) == pid else { return nil }
        let app = AXUIElementCreateApplication(pid)
        guard let window = elementValue(attribute(app, kAXFocusedWindowAttribute as String, budget: budget)),
              let initialWindow = frame(window, budget: budget), initialWindow.intersects(displayBounds),
              (attribute(window, kAXMinimizedAttribute as String, budget: budget) as? Bool) != true else { return nil }

        var stack: [(AXUIElement, Int)] = [(window, 0)]
        var seen: [AXUIElement] = []
        var selected: (AXUIElement, CGRect)?
        while let (element, depth) = stack.popLast() {
            guard budget.live, depth <= maxDepth else { return nil }
            if seen.contains(where: { CFEqual($0, element) }) { continue }
            guard seen.count < maxNodes else { return nil }
            seen.append(element)

            guard let role = attribute(element, kAXRoleAttribute as String, budget: budget) as? String else { return nil }
            if targetRoles.contains(role) {
                var labels = [String]()
                if let name = attribute(element, kAXTitleAttribute as String, budget: budget) as? String { labels.append(name) }
                if let name = attribute(element, kAXDescriptionAttribute as String, budget: budget) as? String { labels.append(name) }
                if role == "AXStaticText", let value = attribute(element, kAXValueAttribute as String, budget: budget) as? String { labels.append(value) }
                if labels.contains(where: { canonical($0) == expected }) {
                    // Geometry unavailable is unknown, not proof of invisibility.
                    guard let bounds = frame(element, budget: budget) else { return nil }
                    if bounds.intersects(initialWindow) && bounds.intersects(displayBounds) {
                        guard selected == nil,
                              normalized(bounds, window: initialWindow, display: displayBounds) != nil else { return nil }
                        selected = (element, bounds)
                    }
                }
            }

            guard let next = children(element, budget: budget),
                  stack.count + seen.count + next.count <= maxNodes else { return nil }
            for child in next.reversed() { stack.append((child, depth + 1)) }
        }

        guard budget.live, let (targetElement, targetBounds) = selected,
              let point = normalized(targetBounds, window: initialWindow, display: displayBounds) else { return nil }
        // Hit-test the actual visible center using AX. A descendant of the
        // candidate is acceptable, but another UI element/window is not.
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system, Float(targetBounds.midX), Float(targetBounds.midY), &hit) == .success,
              var current = hit, budget.live else { return nil }
        var belongs = false
        for _ in 0..<8 {
            if CFEqual(current, targetElement) { belongs = true; break }
            guard let parent = elementValue(attribute(current, kAXParentAttribute as String, budget: budget)),
                  !CFEqual(current, parent) else { break }
            current = parent
        }
        guard belongs, budget.live, focusedPID(system, budget: budget) == pid,
              let currentWindow = elementValue(attribute(app, kAXFocusedWindowAttribute as String, budget: budget)),
              CFEqual(currentWindow, window), frame(currentWindow, budget: budget) == initialWindow,
              frame(targetElement, budget: budget) == targetBounds,
              CGMainDisplayID() == displayID, CGDisplayBounds(displayID) == displayBounds,
              budget.live else { return nil }
        return point
    }
#endif
}
