<div align="center">
  <img src="docs/assets/banner.svg" alt="Skydive Local" width="100%"/>
  <br/>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-3169D9?style=flat-square"/></a>
  <img alt="macOS" src="https://img.shields.io/badge/macOS-13%2B%20target-27354B?style=flat-square"/>
  <img alt="Version" src="https://img.shields.io/badge/status-experimental-F59E0B?style=flat-square"/>
</div>

# Skydive Local

**Talk naturally. Point at what you mean. Stay in control.** Skydive Local is an experimental, voice-first desktop assistant built to keep local operations local while letting you optionally use your existing ChatGPT sign-in through the Codex CLI.

> An independent community project. Not affiliated with OpenAI, Apple, or the official Skydive product. This is a source preview, not a notarized distribution or a claim of feature parity.

## Experience

| Feature | What it does |
| --- | --- |
| **Live Assist (preview)** | One start/stop control for local voice and local screen preview. Say “point to the search box” to request screen-aware cursor movement without a grid. Exact local targets can work without a Codex connection. |
| **Live voice** | Continuous English speech recognition via Vosk, with short spoken responses on macOS. |
| **Cursor control** | Local spoken movement, clicking and scrolling; the optional grid is not required for semantic pointing. AI-guided clicks and typing require review. |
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
    S[Local screen preview] -->|Explicit visual point| X{Unique focused accessibility label?}
    X -->|Yes| P
    X -->|No| T{Unique local OCR label?}
    T -->|Yes| P
    T -->|No, explicitly requested frame| A
    A --> G[Answer / grounded point]
    G -->|Explicit point, valid fresh target| P[Native pointer movement]
    G -->|Other proposed actions| U
    P --> U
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

1. Open the built app and choose **ChatGPT** if you have signed into the local Codex client.
2. Select **Live Assist**. Grant microphone, Screen Recording and Accessibility permissions only if you intend to use them. If macOS asks for a restart, quit and reopen the app.
3. Bring a benign app into view and say “point to the search box.” The new candidate first tries a unique visible accessibility label in the focused app, then local OCR; both are bounded and run without model usage. If neither can ground a target and Codex is connected, an explicit visual request can use one current screen frame. The target must be clear and current. Say “stop listening” to stop.
4. Choose **Local** for deterministic shortcuts without account usage.

This is an experimental, per-request visual control loop. It is not an always-on model video stream or a verified replacement for the official product. Model-backed pointing can be slow and may refuse ambiguous or changing screens.

Click/scroll/text actions require macOS Accessibility permission. Live voice and screen capture do not start at login. See [the user guide](docs/QUICKSTART.md) and [security notes](SECURITY.md) before using them.

## Design principles

- **Local when possible.** Speech decoding and deterministic commands work on the device. ChatGPT questions are network requests; they are not unlimited or free of account limits.
- **Visibility and consent.** Start/stop sessions deliberately. Keep sensitive windows out of shared frames.
- **Human control.** Explicit visual pointing can move the cursor without clicking only when the current native session and target are valid. Other AI-guided interactions remain proposed for review; explicit local spoken pointer commands may act immediately. Speech recognition is imperfect, so supervise all cursor actions.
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

The previous base version compiled on Intel macOS, passed static type checking and production bundling, and connected to Codex. This preview adds a separate grid-free visual point path and native freshness checks. See [Visual Assist validation](docs/VISUAL-ASSIST-VALIDATION.md) for the acceptance gates. The accessibility-first candidate still needs supervised live device testing before claiming real-world parity. A [safe offline test desk](docs/fixtures/visual-assist-targets.html) and [test instructions](docs/fixtures/README.md) are provided for that validation.

- [x] Standalone native app and loopback service
- [x] Local voice decoding, cursor commands and interactive guidance code
- [x] Optional ChatGPT connector and local simulation
- [ ] Independent microphone and pointer end-to-end tests
- [ ] Stronger local-service authentication and per-action safeguards
- [x] Preview of natural semantic pointing with one session control
- [ ] Live visual grounding accuracy, latency and interruption measurements
- [ ] Verified multi-architecture builds and notarized distribution

## Contribute

Issues and focused pull requests are welcome. Include your macOS version, hardware architecture, clear reproduction steps, and whether the problem occurred in Local or ChatGPT mode. Never attach account secrets, private screen captures, or personal conversation history. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Project code is licensed under the existing [MIT License](LICENSE). Vosk dependencies are obtained from their upstream distributions and carry their own licenses; see [third-party notices](mac/voice/NOTICE). Product names are used for compatibility identification only.
