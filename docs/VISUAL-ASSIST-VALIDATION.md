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
