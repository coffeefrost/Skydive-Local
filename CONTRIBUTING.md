# Contributing

Keep each change small, reproducible and scoped. Before opening a pull request:

1. Explain the observed problem and desired behavior.
2. Run `npm run lint` and `npm test`; for native changes, build and verify locally.
3. Document what was tested (including whether the microphone or Accessibility was actually used).
4. Keep screen capture, microphone and local control opt-in. Do not weaken permission checks, add arbitrary command execution, or expose the loopback server.
5. Avoid personal screenshots, credentials, machine-specific paths, and large build products.

Native testing on clean Intel and Apple Silicon Macs is especially valuable. Please do not claim a working interaction before testing it on the actual device.
