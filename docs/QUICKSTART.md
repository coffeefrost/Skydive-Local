# Quick start

## Use the assistant

- **Local mode** recognizes basic commands without model requests. Try “open Calendar”, “open Safari and Downloads”, or “save note: Call the dentist”.
- **ChatGPT mode** uses your existing ChatGPT/Codex sign-in. Connection → Check again checks availability. Account usage limits apply.
- **Live voice** starts continuous English recognition. Move, click, scroll and grid commands are handled locally. Other phrases may be sent to ChatGPT when that mode is selected. Say “stop listening”, select End voice, or use Stop Skydive to stop. Do not use when private conversation or a sensitive app is in focus.
- **Live screen** shows the main display locally with the app window excluded. A selected frame can be included with a question; Follow changes sends successive changed images in ChatGPT mode. Stop following to end automatic requests, and Stop sharing to stop capture.
- **Guide a step** lets you review a one-shot proposed target. Verify the app, position and effect before accepting. If the target has changed, cancel and ask again.
- **Simulator** uses sample data. Practice desktop transactions never send actual mail or delete actual files.

## macOS permissions

- Microphone: required for live voice only.
- Screen Recording: required for live or one-shot visual preview.
- Accessibility: required for native pointer and typing actions.
- Speech Recognition: used by separate Apple Speech dictation; depending on OS support, Apple may handle audio.

Grant only the capabilities you intend to use. If macOS asks for a restart after granting a permission, quit and reopen the app. Quit using Command-Q to stop the local server. See [security guidance](../SECURITY.md).

## Troubleshooting

If ChatGPT connection is unavailable, check that the desktop app is installed and signed in and that Codex usage remains available. Try Local mode without a connection. If the local service cannot start, close any other Skydive Local instance that occupies port 48321; do not kill unrelated processes.
