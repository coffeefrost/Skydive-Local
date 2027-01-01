<div align="center">
  <img src="docs/assets/banner.svg" alt="Skydive Local" width="100%"/>
  <br/>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-3169D9?style=flat-square"/></a>
  <img alt="macOS" src="https://img.shields.io/badge/macOS-13%2B%20target-27354B?style=flat-square"/>
  <img alt="Version" src="https://img.shields.io/badge/status-experimental-F59E0B?style=flat-square"/>
</div>

# Skydive Local

**Talk to your Mac, guide your cursor, and ask AI about what you see.** Skydive Local is an experimental, voice-first desktop assistant built to keep local operations local while letting you optionally use your existing ChatGPT sign-in through the Codex CLI.

> An independent community project. Not affiliated with OpenAI, Apple, or the official Skydive product. This is a source preview, not a notarized distribution or a claim of feature parity.

> **New development preview:** [Visual Assist](https://github.com/coffeefrost/Skydive-Local/tree/visual-assist-preview) introduces one-button voice/screen sessions, grid-free spoken pointing and local OCR before Codex fallback. Cloud tests and Intel Mac native compilation have passed; live screen/microphone/cursor accuracy still needs supervised testing. [Experimental AX grounding](https://github.com/coffeefrost/Skydive-Local/tree/ax-grounding-research) is available separately and is not enabled. **[Next candidate](https://github.com/coffeefrost/Skydive-Local/tree/ax-visual-assist-next):** an accessibility-first offline point path with separate bounded recognition workers, 83 automated tests and a verified Intel native compile. Still awaiting supervised live control testing.

## Experience

| Feature | What it does |
| --- | --- |
| **Live voice** | Continuous English speech recognition via Vosk, with short spoken responses on macOS. |
| **Cursor control** | Direct spoken movement, clicking, scrolling and a numbered screen grid. Explicitly start a voice session first. |
| **Live screen** | Local main-display preview using ScreenCaptureKit; opt in to send a selected frame with a question. |
| **ChatGPT mode** | Questions and guided suggestions use the existing local Codex sign-in and its account allowance. |
| **Local mode** | Simple app, folder and note commands without model requests. |
| **Practice desktop** | An isolated simulator for AI plans, workflows, safety rules and benchmarks. Sample actions are not real emails or file operations. |

## How it works

```mermaid
flowchart LR
    U[User] --> V[Local voice recognition]
    V --> R{Recognized local command?}
    R -->|Yes| M[Native macOS action]
    R -->|Question| A[Optional ChatGPT via Codex]
    S[Local screen preview] -->|Explicitly shared frame| A
    A --> G[Answer / proposed guide]
    G --> U
    M --> U
```

React + TypeScript power the interface; a Swift AppKit shell hosts a WKWebView. A loopback-only Node service brokers approved app and note actions and optional Codex requests. Vosk handles offline speech recognition.

## Build on your Mac

**Prerequisites:** macOS 13+ target, Apple Command Line Tools, Node.js 24, npm, Python 3.11+, and curl. The current native build was compiled on an Intel Mac running macOS 14.8.9. Apple Silicon and other macOS versions have not been independently validated.

```bash
git clone https://github.com/coffeefrost/Skydive-Local.git
cd Skydive-Local
npm ci
python3 scripts/fetch_voice.py
npm run lint
npm test
npm run build
bash mac/build.sh
open "build/Skydive Local.app"
```

The dependency script downloads and verifies the exact Vosk 0.3.44 macOS universal2 wheel and English model by SHA-256. No large vendor files or machine-specific binaries are tracked in Git. The build is locally signed, not notarized. Existing macOS permission prompts are intentionally preserved.

### Try it

1. Open the built app. Choose **Local** for commands without model usage.
2. Select **Live voice** and allow microphone access only if you want to use it.
3. Try “open Calendar”, “move right”, “show grid”, or “stop listening”.
4. To ask screen questions, choose **Live screen**, grant Screen Recording if desired, and switch to ChatGPT mode. Sign in to the installed ChatGPT/Codex app separately.

Click/scroll/text actions require macOS Accessibility permission. Live voice and screen capture do not start at login. See [the user guide](docs/QUICKSTART.md) and [security notes](SECURITY.md) before using them.

## Design principles

- **Local when possible.** Speech decoding and deterministic commands work on the device. ChatGPT questions are network requests; they are not unlimited or free of account limits.
- **Visibility and consent.** Start/stop sessions deliberately. Keep sensitive windows out of shared frames.
- **Human control.** AI-guided interactions are proposed for review; explicit local spoken pointer commands may act immediately. Speech recognition is imperfect, so supervise all cursor actions.
- **Honest progress.** A successful compile is not evidence of flawless real-world desk control.

## Repository

| Path | Purpose |
| --- | --- |
| `src/` | React UI, relay, simulator, voice parser and screen state |
| `mac/` | Native Swift launcher, screen capture, cursor, audio and local voice bridge |
| `server/` | Loopback HTTP service, constrained Codex integration and app actions |
| `scripts/` | Reproducible voice asset setup |
| `docs/` | User guide and project artwork |

## Status and roadmap

The latest local source includes the voice interface and native cursor commands. The Intel Mac build passed static type checking, production bundling, code-signature verification and loopback startup. Recorded-command recognition was tested during development; live microphone, Accessibility interaction and other hardware combinations still need independent verification.

- [x] Standalone native app and loopback service
- [x] Local voice decoding, cursor commands and interactive guidance code
- [x] Optional ChatGPT connector and local simulation
- [ ] Independent microphone and pointer end-to-end tests
- [ ] Stronger local-service authentication and per-action safeguards
- [ ] Better speech confidence, target verification and interruption handling
- [ ] Verified multi-architecture builds and notarized distribution

## Contribute

Issues and focused pull requests are welcome. Include your macOS version, hardware architecture, clear reproduction steps, and whether the problem occurred in Local or ChatGPT mode. Never attach account secrets, private screen captures, or personal conversation history. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Project code is licensed under the existing [MIT License](LICENSE). Vosk dependencies are obtained from their upstream distributions and carry their own licenses; see [third-party notices](mac/voice/NOTICE). Product names are used for compatibility identification only.
