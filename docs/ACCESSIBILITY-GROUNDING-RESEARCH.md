# Local accessibility target research — not enabled

This is an optional experimental module, not part of the Visual Assist runtime.
It investigates a faster path than screenshot OCR: match a unique, exact label
in the front focused application's accessibility tree, validate visibility,
bounds, native hit testing, focus and display geometry, then return a point
to the existing one-use screen reservation. It does not capture, click, type,
or send information to a model. It never prompts for new permissions.

The bounded traversal refuses ambiguity, hidden/partially clipped targets,
unsupported or unresponsive applications, and uncertain geometry. The caller
must still have an opt-in current voice/screen session and independently
validate its existing frame/token. Real-device accessibility lookup, timing,
and ambiguity need supervised validation before enabling this module.

The synthetic tests check geometry/uniqueness, not real accessibility behavior:

```bash
bash mac/compiler.sh -framework Vision mac/LocalGrounding.swift mac/AccessibleGrounding.swift mac/tests/AccessibleGroundingTests.swift -o /tmp/skydive-ax-tests
/tmp/skydive-ax-tests
```

## Native fixture result

Compiled on Intel macOS 14 against the native SDK; all 13 synthetic
geometry and uniqueness cases passed. This verifies compilation and pure
selection only, not permissions, real application AX traversal, latency
or interaction. Still not integrated or enabled.
