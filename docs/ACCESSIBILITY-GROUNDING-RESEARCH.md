# Local accessibility target integration candidate

This candidate integrates the optional experimental module ahead of screenshot OCR. It is active in this candidate only, not in the previously packaged preview or stable main.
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
or interaction. Those results were for the earlier standalone research module; the current integration candidate requires new native compilation and supervised runtime validation.

## Integration contract

AX lookup has a 0.65-second stage budget within the existing 3.5-second total local timebox. An unsuccessful or ambiguous lookup falls back to OCR and then (only if connected and explicitly requested) Codex. It reads eligible labels locally, never input values, and never clicks or types. The same native voice session, frame reservation, display and visible-window checks are required for all point paths. The app must be focused on an ordinary target app for AX lookup; if Skydive is focused, the local OCR or Codex routes may still be available. No actual AX latency or live accuracy is claimed.

Cold OCR was measured at 18.068 seconds on a synthetic Intel Mac case.
The refined candidate therefore uses independent AX and OCR lanes, at most
one active worker per lane, with the same 3.5-second shared deadline. A busy
or abandoned lane cannot queue unlimited work or block the other lane.
Cloud source checks and mocked orchestration passed; live native timing
still needs a supervised test.
