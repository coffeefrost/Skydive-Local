# Visual Assist — preview acceptance criteria

**Goal:** grid-free spoken pointing on a real Mac. Keep one obvious start/stop control. This is not claimed to be the official Skydive product or to achieve its latency.

## Data flow

1. The user deliberately starts a visible voice/screen session and grants only the macOS permissions they wish to use.
2. The device recognizes speech locally. Explicit natural requests to point at visible things are handled as point-only intents, not arbitrary code or instructions from the screen.
3. An explicit visual request can use a fresh captured main-display frame. If sent to Codex, the user may consume account allowance; never send private information just because a frame contains it.
4. A bounded, validated response identifies one possible target. A low-confidence, stale, malformed, changed-window or ambiguous response must not move the pointer.
5. Only the native point path can move the real cursor without a separate click; it never clicks, types, submits or performs a destructive action. The user can stop or decline at any time.

A local preview is not equivalent to a continuous AI video feed. Model-backed targeting depends on account availability, latency, grounding accuracy, and screen stability. A local preview session alone does not authorize continuous uploads.

## Acceptance checklist

- [ ] Start with missing microphone, Screen Recording or Accessibility permission. Show a specific actionable error; never bypass OS permissions.
- [ ] Say “point to the Search box” on a benign app with a uniquely visible target; observe the pointer landing, no click.
- [ ] Try a missing/ambiguous target: no pointer movement.
- [ ] Change active window, resize/move it or change the display during inference: no pointer movement from a stale result.
- [ ] Stop while inference or movement is pending: cancel pending work, cease capture and speech, no subsequent pointer motion.
- [ ] A malicious instruction displayed in the screenshot, an ordinary question, or an ambiguous utterance cannot authorize an automatic pointer action.
- [ ] Repeat on Intel macOS 14 and Apple silicon where available. Record time from end of speech to motion and correctness over a set of representative targets. Do not advertise official Skydive equivalence without measured comparison.

Run the existing type-check, unit tests and production bundle plus the new focused contract tests; verify native Swift on macOS and run real interactive cases separately. Synthetic screenshots/mocks are useful for regression coverage but do not verify real screen capture, microphone input or Accessibility events.

## Preview evidence

- Cloud type check and 64 automated tests passed, including the original 50 tests, mock screen-target requests, origin/consent checks, cancellation and static native guardrails.
- A mocked browser smoke harness is provided in `tests/visual-assist-browser-smoke.mjs`. It was not executed on this cloud because the Chromium executable was unavailable.
- Native compilation, macOS Screen Recording, microphone recognition and cursor movement are separate gates. This branch is a source preview until those are verified.

## Intel Mac native validation

- Exact preview commit `660d8c4bbb657766b0b26f3278e9929cc625c988` compiled and linked as an x86_64 Mach-O executable on macOS 14 with Apple Swift 6.0.3 in Swift 5 mode. The native app was not replaced or launched during this check.
- The 15 pure native-grounding selector cases passed.
- The initial Vision `.fast` mode recognized synthetic text but returned confidence 0.50 for SEARCH and 0.30 for OPTIONS, so the conservative selector correctly refused. Switching to `.accurate` gave SEARCH confidence 1.0 in that fixture. Three actual Vision cases (unique, duplicate, absent) passed on an offscreen synthetic image, with the unique request taking approximately 2.39 seconds. The optional OCR timebox was adjusted to 3.5 seconds; after timeout the code still falls back to Codex. This is not a benchmark of live UI or overall speech-to-cursor latency.
- Reproduce native synthetic recognition (no screen permissions needed):

  ```bash
  bash mac/compiler.sh -framework Vision -framework CoreText mac/LocalGrounding.swift mac/tests/SyntheticVisionTests.swift -o /tmp/skydive-vision-test
  /tmp/skydive-vision-test
  ```

- Live Screen Recording, microphone and actual pointer movement still require supervised Mac validation.

**Final preview packaging:** source commit `97430c538ad5469f42583111dee08f6e1c8b6f2d` compiled and linked again on Intel macOS 14. Its production web bundle and native runtime modules were packaged into a separate locally ad-hoc-signed Intel preview app. Deep signature verification and ZIP integrity passed; the packaged loopback served the new Live Assist assets and a mocked connection status. This package is not notarized and was not launched or granted permissions. The existing app was not replaced. A separate supervised test is still needed for live microphone, screen capture, actual Codex vision output and cursor accuracy.
