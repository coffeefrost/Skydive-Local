# Security and privacy

Skydive Local is an experimental personal assistant for a trusted Mac. It is not ready for unattended control, shared computers, or remote exposure.

- The local HTTP service binds to **127.0.0.1:48321**. Browser origin and request checks are present but are not a substitute for authentication against other local processes. Never expose this port through a tunnel or public interface.
- Live voice is opt-in. Recognized local pointer commands may immediately move, click, scroll or type. Recognition can mishear; only enable Accessibility when you intend to use these features, and remain present.
- ChatGPT mode uses local Codex sign-in and sends the current prompt plus bounded history and any expressly shared screen frame. Automatic follow mode can send multiple changed frames. Disable it before opening sensitive content. Local voice decoding and preview do not themselves upload recorded audio or frames.
- No API credentials, private voice recordings, personal screenshots, build caches, extracted third-party icons or machine-specific artifacts are included in this source repository.
- When you stop a session, requests already sent may have consumed account allowance. Quit the app to end local service activity.

Report suspected vulnerabilities privately via GitHub's vulnerability reporting feature if available. Otherwise open a minimal issue asking the maintainer for a private reporting channel; do not publish exploit details or private data.
