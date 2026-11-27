# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

University computer science students, bootcamp graduates, and early-career software engineers preparing on personal macOS, Windows, or Linux laptops who cannot afford paid subscription or credit-gated interview platforms.

## Product Purpose

OpenRound (`npx openround`) is an open-source, 100% free, local-first AI Coding Interview Simulator. It gives candidates unlimited practice in realistic technical screens and modern AI-assisted multi-file coding rounds with honest rubric-based readiness feedback.

## Positioning

Unlike recruiter-side screening platforms or static problem-grinding sites, OpenRound pairs a zero-cost Bring-Your-Own-CLI engine (OpenCode free models, Google Gemini CLI, or offline Ollama) with a live 1-on-1 camera and hands-free voice AI interviewer sitting beside the candidate while they write and run real multi-language code locally.

## Operating Context

Candidates launch the app locally from a terminal (`npx openround` or `npm start`) in a daytime study space, dorm room, library, or home desk. During an interview session, they read a problem brief on the left, edit multi-file code and run visible test suites in the center, and speak out loud on a live 1-on-1 camera and voice call with an AI Senior Engineer on the right (plus an optional AI Copilot tab in AI-Assisted Coding Round mode).

## Capabilities and Constraints

- Zero paid API keys, zero signups, zero external telemetry, and zero native C++ Node addons (`"dependencies": {}`).
- Dynamic workspace generation for any language (Python, TypeScript, JavaScript, Java, C++, Go, Rust, SQL, C#, or custom languages) and any skill track or custom prompt.
- Two interview modes: Solo AI Interviewer Mode and 2026 AI-Assisted Multi-File Coding Round Mode (where the interviewer actively verifies ownership of accepted Copilot changes).
- Verified local sandbox execution with automatic fallback to AI-Reviewed Test Execution when a compiler is absent.
- Live 1-on-1 video self-view (`getUserMedia`) and hands-free continuous Speech-to-Text + sentence-streaming Text-to-Speech (`Web Speech API`), not a text-chat interface.
- Post-interview scorecard running hidden test suites, 4 mode-specific rubric sub-scores, Top 3 improvements, Markdown export, and one-click weak-area practice pre-fill.

## Brand Commitments

- **Unified Readable Daylight Theme:** Clean, high-contrast, proper light theme across the entire interface—including app shell, code editor, live call rail, and test console. Never use a dark theme, neon-on-black developer clichés, or gimmicky decorative themes.
- **Balanced 3-Pane Studio:** In the Interview Room, keep the Problem Brief on the left, the CodeMirror editor and Visible Test Console in the center, and the Live 1-on-1 Video/Voice Call rail on the right.
- **Live Person, Not Chat:** The interviewer presence must read and behave like a live interactive colleague on a call sitting next to you, never a messaging chatbot.

## Evidence on Hand

- Working local Node HTTP/SSE backend (`src/server/`), Vitest suite (`tests/openround.test.ts`), and 4-screen React + CodeMirror 6 frontend (`src/client/`).
- No commercial customer logos, testimonials, or external benchmark claims exist and none may be fabricated.

## Product Principles

1. Clarity under time pressure: during a timed coding interview, every label, line of code, test error, and spoken caption must be effortlessly legible at a glance.
2. Earned familiarity: controls, tabs, file trees, and call buttons should work immediately the way an engineer expects on first sight.
3. Zero-cost local autonomy: everything runs reliably out of the box on student laptops across macOS, Windows, and Linux.
4. Honest pedagogy: the interviewer probes reasoning without leaking solutions, and scorecards cite concrete evidence from the candidate's actual code and spoken defense.
