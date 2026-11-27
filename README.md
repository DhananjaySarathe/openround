# OpenRound

**The 100% Free, Local-First AI Coding & Code-Defense Interview Simulator for Students and Developers.**

Modern engineering interviews (like HackerRank's 2026 AI-Enabled IDE rounds) no longer just test whether you can raw-code algorithms from memory. Companies give you an AI assistant inside the IDE, expect you to build fast, and then **grill you live on every line in your workspace**: *"What breaks if line 49 is deleted?"*, *"How does this service behave if two duplicate webhooks hit at the exact same millisecond?"*, *"What fails if this runs across two servers?"*

Recruiter platforms charge companies thousands of dollars, and candidate prep sites lock mock interviews behind expensive per-session credits. **OpenRound** is the open-source, `$0`-cost candidate twin that runs 100% locally on **Windows, macOS, and Linux**—powered by whatever AI subscription CLI or free model runtime you already have.

---

## Launch in 1 Command (Windows, macOS & Linux)

Make sure **Node.js 18+** is installed ([nodejs.org](https://nodejs.org)), then run in **PowerShell / Command Prompt (Windows)** or **Terminal (macOS / Linux)**:

```bash
npx github:DhananjaySarathe/openround
```

*(Or run locally from a clone with `npm start`.)*

Because OpenRound ships a pre-compiled bundle with **zero runtime npm dependencies (`"dependencies": {}`)**, no Docker, no database, and no C++ `node-gyp` build tools, it launches in seconds on both Windows and Mac laptops and opens `http://127.0.0.1:4321` automatically.

---

## What Users Need (Requirements)

### Required (Only 2 Things)
1. **Node.js 18 or newer** (Windows 10/11, macOS, or Linux) + a modern browser (**Chrome** or **Microsoft Edge** recommended for Web Speech & webcam support).
2. **Any ONE Free or Existing-Subscription AI CLI** (OpenRound strips `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, and `GOOGLE_API_KEY` automatically so you are **never** billed pay-per-token API credits):
   - **OpenCode CLI (`$0` Free Models — Zero Signup Needed):**
     - macOS / Linux: `curl -fsSL https://opencode.ai/install | bash`
     - Windows (PowerShell): `npm install -g opencode-ai`
   - **Claude Code CLI** *(uses your existing Claude Pro / Max / Team login)*:
     - `npm install -g @anthropic-ai/claude-code && claude auth login`
   - **OpenAI Codex CLI** *(uses your existing ChatGPT Plus / Pro / Team login)*:
     - `npm install -g @openai/codex && codex login`
   - **Google Gemini CLI** *(free Google login or Gemini subscription)*:
     - `npm install -g @google/gemini-cli && gemini`
   - **Ollama** *(100% offline local models)*:
     - Install from [ollama.com](https://ollama.com) and run `ollama pull qwen2.5-coder:7b`

### Optional Upgrades (Auto-Detected When Present, Graceful Fallbacks Otherwise)
- **Local Language Compilers** (`python`, `node`, `g++`/`clang++`, `javac`, `go`, `rustc`, `sqlite3`, `dotnet`, `ruby`, `php`): If installed, OpenRound executes visible and hidden test suites natively inside an isolated local sandbox. **If a compiler isn't installed on the student's laptop, OpenRound automatically falls back to AI-Verified Test Execution** so every language still works out of the box!
- **VoiceStudio Neural Voice (`http://127.0.0.1:3900`) & Local `whisper-cli`:** If [VoiceStudio](https://github.com/debpalash/VoiceStudio) is running locally (available for Windows, macOS, and Linux), OpenRound automatically upgrades the AI Interviewer to sub-second local neural voices (`KittenTTS` / `VoxCPM2`). Otherwise, it automatically falls back to built-in browser voices (such as Windows Edge Natural voices or macOS system voices) and browser Speech-to-Text.

---

## Core Features

- **2-Phase HackerRank 2026 Interview Flow:**
  - **Phase 1 — Build with Built-In IDE AI:** Multi-file realistic engineering tasks (Backend/APIs, Debugging, Concurrency, SQL, Frontend State, DSA, or any custom prompt/language) with an integrated **IDE AI Assistant** and **Visible Test Console** right beneath the CodeMirror 6 editor—plus an optional **Guarded Mode** without IDE AI.
  - **Phase 2 — Locked Code + Live Spoken Code Defense:** Locks your code with 1-indexed line numbers and conducts a 3-question spoken viva probing exact line deletions (*"What breaks if line 49 is removed?"*), concurrency/failure behavior, and production scale trade-offs.
- **Live 1-on-1 Video & Zero-Enter Hands-Free Voice Call:**
  - Real-time Web Audio **Acoustic Voice Activity Detection (VAD)**: speak naturally with just a **Mute Mic / Unmute Mic** toggle—pausing for ~2.4 seconds automatically sends your spoken answer without touching Enter.
  - **Live Webcam Presence Tracking:** Watches your camera frame locally in the browser and calls out live if you step out of frame, cover the lens, or turn off your camera during the session.
- **Honest Ownership Scorecard & Practice Loop:**
  - Runs hidden edge-case tests and grades **Code Ownership & Line-by-Line Defense**, **System Behavior & Edge-Case Resilience**, **AI Fluency & Prompt Supervision**, and **Architecture & Code Quality**, with one-click **Markdown Export** and **Practice Weak Area Again**.

---

## Contributing / Building from Source

```bash
git clone https://github.com/DhananjaySarathe/openround.git
cd openround
npm install       # Installs TypeScript, Vite, React & Vitest dev tools
npm run build     # Builds dist/client and dist/server
npm test          # Runs automated cross-platform & sandbox verification suite
npm start         # Starts local server on http://127.0.0.1:4321
```

## License

MIT
