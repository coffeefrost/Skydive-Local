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

    private static let maxNodes = 220
    private static let maxDepth = 18
    private static let targetRoles: Set<String> = [
        "AXButton", "AXCheckBox", "AXRadioButton", "AXLink", "AXMenuButton",
        "AXPopUpButton", "AXComboBox", "AXTextField", "AXSearchField",
        "AXTab", "AXDisclosureTriangle", "AXSwitch"
    ]

    /// No arbitrary AXValue text, not even static text. OCR is the
    /// fallback for visible document labels and unlabeled controls.
    static func mayReadLabels(role: String, subrole: String?) -> Bool {
        targetRoles.contains(role) && subrole != "AXSecureTextField" && subrole != "AXPasswordField"
    }

    static func labels(role: String, subrole: String?, title: String?, description: String?) -> [String] {
        guard mayReadLabels(role: role, subrole: subrole) else { return [] }
        return [title, description].compactMap { $0 }
    }

#if canImport(ApplicationServices) && canImport(CoreGraphics)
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

    /// One bounded IPC for metadata instead of four individual calls. With
    /// zero options, per-attribute errors are AXValue(.axError) placeholders.
    /// Only unsupported/no-value may be ignored; any timeout or invalid
    /// element invalidates the search instead of overlooking a duplicate.
    private static func attributes(_ element: AXUIElement, _ names: [String],
                                   budget: Budget) -> [String: CFTypeRef]? {
        guard budget.prepare(element) else { return nil }
        var raw: CFArray?
        let status = AXUIElementCopyMultipleAttributeValues(
            element, names as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &raw)
        guard status == .success, let values = raw as? [Any], values.count == names.count else {
            budget.fail(); return nil
        }
        var result: [String: CFTypeRef] = [:]
        for (name, item) in zip(names, values) {
            let value = item as CFTypeRef
            if CFGetTypeID(value) == AXValueGetTypeID() {
                let ax = value as! AXValue
                if AXValueGetType(ax) == .axError {
                    var code = AXError.success
                    guard AXValueGetValue(ax, .axError, &code),
                          code == .attributeUnsupported || code == .noValue else {
                        budget.fail(); return nil
                    }
                    continue
                }
            }
            if item is NSNull { continue }
            result[name] = value
        }
        guard budget.live else { return nil }
        return result
    }

    /// Check role/subrole first, so secure fields and document containers do
    /// not even have title/description queried. A role timeout is not missing
    /// metadata; it aborts the lookup via the shared budget failure flag.
    private static func accessibleLabels(_ element: AXUIElement, budget: Budget) -> [String]? {
        let roleName = kAXRoleAttribute as String, subroleName = kAXSubroleAttribute as String
        let titleName = kAXTitleAttribute as String, descriptionName = kAXDescriptionAttribute as String
        guard let roleFields = attributes(element, [roleName, subroleName], budget: budget),
              let role = roleFields[roleName] as? String else { return nil }
        let subrole = roleFields[subroleName] as? String
        guard mayReadLabels(role: role, subrole: subrole) else { return [] }
        guard let fields = attributes(element, [titleName, descriptionName], budget: budget) else { return nil }
        return labels(role: role, subrole: subrole, title: fields[titleName] as? String,
                      description: fields[descriptionName] as? String)
    }

    private static func elementValue(_ value: CFTypeRef?) -> AXUIElement? {
        guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    private static func frame(_ element: AXUIElement, budget: Budget) -> CGRect? {
        let position = kAXPositionAttribute as String, size = kAXSizeAttribute as String
        guard let fields = attributes(element, [position, size], budget: budget),
              let rawPosition = fields[position], let rawSize = fields[size],
              CFGetTypeID(rawPosition) == AXValueGetTypeID(),
              CFGetTypeID(rawSize) == AXValueGetTypeID() else { return nil }
        let p = rawPosition as! AXValue, s = rawSize as! AXValue
        var point = CGPoint.zero
        var extent = CGSize.zero
        guard AXValueGetType(p) == .cgPoint, AXValueGetType(s) == .cgSize,
              AXValueGetValue(p, .cgPoint, &point), AXValueGetValue(s, .cgSize, &extent) else { return nil }
        let rect = CGRect(origin: point, size: extent)
        return valid(rect) ? rect : nil
    }

    private static func children(_ element: AXUIElement, budget: Budget) -> [AXUIElement]? {
        // Prefer the application's explicit visible-child view. Large web
        // areas/scroll lists otherwise exhaust the budget on offscreen nodes.
        // Never trust a capped/incomplete returned list.
        for name in [kAXVisibleChildrenAttribute as String, kAXChildrenAttribute as String] {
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

    private static func frontmost(_ app: AXUIElement, budget: Budget) -> Bool {
        // App-scoped, timed AX attribute only. A system-wide AX object would
        // need global timeout settings and could block unrelated AX work.
        return (attribute(app, kAXFrontmostAttribute as String, budget: budget) as? Bool) == true
            && budget.live
    }

    private static func visibleWindow(_ point: CGPoint, pid: pid_t) -> CGWindowID? {
        // App-scoped AX hit-testing alone may ignore an overlapping foreign
        // window. Resolve the first actual on-screen window at this point.
        guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                        kCGNullWindowID) as? [[String: Any]] else { return nil }
        for item in windows {
            guard ((item[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1) > 0 else { continue }
            guard let raw = item[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: raw as CFDictionary),
                  [bounds.origin.x, bounds.origin.y, bounds.size.width, bounds.size.height].allSatisfy({ $0.isFinite })
            else { return nil }
            guard bounds.contains(point) else { continue }
            guard item[kCGWindowOwnerPID as String] as? pid_t == pid,
                  item[kCGWindowLayer as String] as? Int == 0,
                  let id = item[kCGWindowNumber as String] as? CGWindowID else { return nil }
            return id
        }
        return nil
    }

    /// Exact actionable label in the front focused window only. No AXValue
    /// read, even for static text or inputs. Unlabeled text uses OCR fallback.
    static func find(target: String, pid: pid_t, displayID: CGDirectDisplayID,
                     displayBounds: CGRect, maxDuration: TimeInterval = 0.65) -> LocalGrounding.Point? {
        guard let expected = canonical(target), pid > 0,
              pid != ProcessInfo.processInfo.processIdentifier,
              maxDuration.isFinite, maxDuration > 0, maxDuration <= 1,
              valid(displayBounds), CGMainDisplayID() == displayID,
              CGDisplayBounds(displayID) == displayBounds, AXIsProcessTrusted() else { return nil }
        let budget = Budget(duration: maxDuration)
        let app = AXUIElementCreateApplication(pid)
        guard frontmost(app, budget: budget), let window = elementValue(attribute(app, kAXFocusedWindowAttribute as String, budget: budget)),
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

            guard let names = accessibleLabels(element, budget: budget) else { return nil }
            if !names.isEmpty {
                if names.contains(where: { canonical($0) == expected }) {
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
        let center = CGPoint(x: targetBounds.midX, y: targetBounds.midY)
        guard let windowID = visibleWindow(center, pid: pid), budget.prepare(app) else { return nil }
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(app, Float(center.x), Float(center.y), &hit) == .success,
              var current = hit, budget.live else { return nil }
        var belongs = false
        for _ in 0..<8 {
            if CFEqual(current, targetElement) { belongs = true; break }
            guard let parent = elementValue(attribute(current, kAXParentAttribute as String, budget: budget)),
                  !CFEqual(current, parent) else { break }
            current = parent
        }
        guard belongs, budget.live, frontmost(app, budget: budget),
              let currentWindow = elementValue(attribute(app, kAXFocusedWindowAttribute as String, budget: budget)),
              CFEqual(currentWindow, window), frame(currentWindow, budget: budget) == initialWindow,
              frame(targetElement, budget: budget) == targetBounds,
              let currentLabels = accessibleLabels(targetElement, budget: budget),
              currentLabels.contains(where: { canonical($0) == expected }),
              CGMainDisplayID() == displayID, CGDisplayBounds(displayID) == displayBounds,
              visibleWindow(center, pid: pid) == windowID, budget.live else { return nil }
        return point
    }
#endif
}
