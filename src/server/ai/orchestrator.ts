import { randomUUID } from 'node:crypto';
import type {
  ChatMessage,
  DifficultyLevel,
  InterviewMode,
  PrivateRubric,
  ReadinessSignal,
  Scorecard,
  SessionConfig,
  StoredInterviewSession,
  SubScoreItem,
  WorkspaceFile,
} from '../../shared/types.js';
import { normalizeLanguageId } from '../env/detector.js';
import { executeTestSuite } from '../runner/codeRunner.js';
import { sanitizeRelativePath } from '../store.js';
import { generateStructuredJson, generateText } from './adapters.js';

export const DEFENSE_TOTAL_QUESTIONS = 3;

function getLanguageHarnessGuide(language: string): string {
  const id = normalizeLanguageId(language);
  switch (id) {
    case 'python':
      return `- Use standard Python 3 stdlib only (no third-party pip packages).
- Starter file(s): realistic modules such as "service.py", "store.py", or "solution.py".
- Visible test file: "test_visible.py" importing from the starter file(s), running clear test functions, printing "PASS: <case>" or "FAIL: <case>", and exiting with sys.exit(1) if any assertion fails (0 if all pass).
- Hidden test file: "test_hidden.py" with the same standalone runner pattern testing tricky edge cases, boundary inputs, concurrency/state invariants, and scale.`;
    case 'javascript':
      return `- Use Node.js ESM (.mjs) with built-in 'node:assert/strict' ONLY (zero external npm packages).
- Starter file(s): e.g. "service.mjs" (plus helper ".mjs" modules in ai-assisted mode) using named exports.
- Visible test file: "test_visible.mjs" importing the exports, printing PASS/FAIL per test case, exiting process.exit(1) on any failure.
- Hidden test file: "test_hidden.mjs" testing edge cases, state mutations, and unexpected inputs.`;
    case 'typescript':
      return `- Use standard TypeScript (.ts) compatible with Node's native type-stripping: use 'import type' for types, standard interfaces/type aliases/functions/classes (avoid 'enum' or constructor parameter properties), and built-in 'node:assert/strict' with explicit '.ts' relative import extensions (e.g. import { handleRequest } from './service.ts').
- Visible test file: "test_visible.ts", Hidden test file: "test_hidden.ts". Exit process.exit(1) on failure.`;
    case 'cpp':
      return `- Use standard C++17 (<iostream>, <vector>, <string>, <unordered_map>, <cassert>, etc.).
- IMPORTANT: Starter file(s) MUST NOT define int main() — put declarations/implementations in header/source files like "solution.hpp" (and optional helper ".hpp"/".cpp" files).
- Visible test file: "test_visible.cpp" #including "solution.hpp" and defining int main() that runs visible test cases, prints PASS/FAIL, and returns 1 on failure (0 on pass).
- Hidden test file: "test_hidden.cpp" #including "solution.hpp" and defining int main() for hidden edge cases (only one test main file is compiled at a time).`;
    case 'java':
      return `- Use flat default-package Java (NO 'package ...;' statement so javac compiles directly in workspace root).
- Starter file(s): e.g. "Solution.java" (and extra classes like "OrderService.java" in ai-assisted mode) WITHOUT a test main.
- Visible test file: "VisibleTestMain.java" with 'public class VisibleTestMain { public static void main(String[] args) ... }' printing PASS/FAIL and calling System.exit(1) on any failed check.
- Hidden test file: "HiddenTestMain.java" with 'public class HiddenTestMain { public static void main(String[] args) ... }'.`;
    case 'go':
      return `- Use 'package main' across files with Go standard library only.
- Starter file(s): e.g. "solution.go" (NO func main()).
- Visible test file: "visible_main.go" with func main() running checks, printing PASS/FAIL, calling os.Exit(1) on failure.
- Hidden test file: "hidden_main.go" with func main() running hidden edge cases.`;
    case 'rust':
      return `- Use Rust standard library only.
- Starter file: "solution.rs" containing public functions/structs.
- Visible test file: "test_visible.rs" declaring 'mod solution;' and 'fn main()' with assertions printing PASS/FAIL (panicking/exiting non-zero on failure).
- Hidden test file: "test_hidden.rs" declaring 'mod solution;' and 'fn main()' for hidden edge cases.`;
    case 'sql':
      return `- Target SQLite 3 standard SQL.
- Starter file(s): "schema.sql" (CREATE TABLE + sample INSERT seed data, readOnly: false) and "solution.sql" where the candidate defines a VIEW (e.g. CREATE VIEW answer_view AS ...) or query object described in the brief.
- Visible test file: "test_visible.sql" that verifies "answer_view" using SQLite temp triggers that abort with a clear message on wrong row counts/values:
  CREATE TEMP TABLE _check_v(id INT);
  CREATE TEMP TRIGGER t_v1 BEFORE INSERT ON _check_v WHEN (SELECT COUNT(*) FROM answer_view) != <expected> BEGIN SELECT RAISE(ABORT, 'FAIL: expected ...'); END;
  INSERT INTO _check_v VALUES (1);
  SELECT 'PASS: visible SQL checks passed';
- Hidden test file: "test_hidden.sql" inserting additional tricky edge-case rows into the tables and verifying "answer_view" with RAISE(ABORT, ...) triggers.`;
    default:
      return `- Use ONLY ${language}'s built-in standard library (zero external package installation).
- Starter file(s) should use idiomatic filenames/extensions for ${language}.
- Visible test file and hidden test file must be self-contained scripts/programs that import/include the starter code, print clear PASS/FAIL lines per test case, and exit with exit code 1 on failure or 0 when all checks pass.`;
  }
}

function difficultyLabel(diff: DifficultyLevel): string {
  switch (diff) {
    case 'intern':
      return 'Intern / Fresher (University & New Grad — clean engineering fundamentals, clear edge cases)';
    case 'sde1':
      return 'SDE-1 (Early-Career — realistic production behavior, state/error handling, modular code)';
    case 'sde2':
      return 'SDE-2 (Mid-Level — subtle failure modes, concurrency/idempotency/caching invariants, scale trade-offs)';
    case 'senior':
      return 'Senior Engineer (High bar — distributed/production edge cases, architectural trade-offs, defensive design)';
  }
}

function formatWithLineNumbers(code: string, maxChars = 6500): string {
  const sliced = code.slice(0, maxChars);
  return sliced
    .split('\n')
    .map((line, idx) => `${String(idx + 1).padStart(3, ' ')} | ${line}`)
    .join('\n');
}

export async function generateInterviewSession(
  config: SessionConfig,
  onProgress?: (stage: string) => void
): Promise<StoredInterviewSession> {
  onProgress?.(`Designing modern ${config.language} engineering workspace...`);

  const topicDescription = config.customTopic?.trim()
    ? `${config.track} — Specifically focused on: "${config.customTopic.trim()}"`
    : config.track;

  const modeInstructions =
    config.mode === 'ai-assisted'
      ? `INTERVIEW FORMAT: 2026 HackerRank Next-Gen AI-Enabled Round + Live Code Defense.
- Candidates have a built-in IDE AI Assistant inside the workspace and are EXPECTED to collaborate with AI to build/fix code fast, followed by a rigorous spoken Live Code Defense where the AI Interviewer grills them on exact lines, "what happens if we remove line X", and how the server/system behaves under edge cases!
- Generate a realistic practical codebase (2 to 3 starter source files — e.g. an API/service handler + state/store/policy module + models, or realistic multi-part system module) rather than a contrived trivia puzzle.
- Include a "copilotSubtleTrap" in the rubric: a realistic production edge case (e.g. duplicate retry idempotency, stale cache entry, race/ordering bug, partial failure rollback, unbounded memory growth, or boundary condition) that naive AI prompts often miss if accepted blindly.
- Starter code MUST leave the bug-fix or feature incomplete so visible tests initially fail until implemented.`
      : `INTERVIEW FORMAT: Guarded Coding Round (No IDE Copilot) + Live Code Defense.
- Generate 1 to 2 practical starter source file(s) where the candidate implements or fixes core logic without an IDE AI assistant, followed by a spoken Live Code Defense on their exact lines and runtime behavior.
- Starter code MUST initially fail visible tests until solved.`;

  const prompt = `You are a Principal Engineering Assessment Designer creating a modern, practical 2026 technical interview (modeled after HackerRank's AI-Enabled IDE + Live Code Defense rounds).

CANDIDATE CONFIGURATION:
- Programming Language: ${config.language}
- Skill Track / Topic: ${topicDescription}
- Difficulty Level: ${difficultyLabel(config.difficulty)}
- Duration: ${config.durationMinutes} minutes
- ${modeInstructions}

LANGUAGE & TEST RUNNER RULES:
${getLanguageHarnessGuide(config.language)}

CRITICAL QUALITY RULES:
1. Prefer realistic, job-relevant scenarios (e.g. request handling, idempotency, caching, rate limiting, event processing, stateful validation, bug diagnosis, data transformation) where asking "How will the system behave if X happens?" or "What breaks if line Y is removed?" feels 100% authentic!
2. Ensure function/class/view names in starterFiles EXACTLY match what visibleTestFiles and hiddenTestFiles import and call!
3. Visible tests (3-4 test cases) check core behavior described in the brief.
4. Hidden tests (4-6 test cases) check subtle production edge cases: empty/malformed inputs, duplicate retries, boundary limits, state isolation/mutation, and scale.
5. Verify mentally that a clean implementation in ${config.language} compiles and passes BOTH visibleTestFiles and hiddenTestFiles with exit code 0, while the starterFiles as-given fail cleanly without syntax errors.

Return ONLY a single valid JSON object matching this exact structure (no markdown code fences around the JSON, escape all newlines inside strings as \\n):
{
  "title": "Concise realistic engineering task title",
  "summary": "One-sentence summary of the system/problem",
  "problemBriefMarkdown": "Well-structured Markdown brief with ## Scenario, ## Requirements, ## Examples, and ## Edge Cases & Constraints (do NOT reveal hidden test cases or solution)",
  "runHintCommand": "Human-readable command showing how tests run",
  "starterFiles": [
    { "path": "filename.ext", "content": "starter source code" }
  ],
  "visibleTestFiles": [
    { "path": "test_visible.ext", "content": "self-contained visible test runner code" }
  ],
  "hiddenTestFiles": [
    { "path": "test_hidden.ext", "content": "self-contained hidden test runner code" }
  ],
  "rubric": {
    "expectedApproach": "Clear explanation of the clean production-ready design and invariants",
    "targetTimeComplexity": "e.g. O(1) per request / O(N log N)",
    "targetSpaceComplexity": "e.g. O(K) active keys",
    "keyEdgeCases": ["concrete edge case 1", "concrete edge case 2", "concrete edge case 3"],
    "probingQuestions": [
      "What-if runtime behavior question 1",
      "Line-removal / invariant question 2",
      "Scale / failure trade-off question 3"
    ],
    "hintsLadder": [
      "Small conceptual nudge without giving away code",
      "Stronger structural hint if candidate remains stuck"
    ],
    "copilotSubtleTrap": "Realistic production edge case naive AI-generated code often overlooks",
    "ownershipDefensePrompts": [
      "What happens to system behavior if a specific guard/line is removed?",
      "How does this behave under duplicate/concurrent/malformed input?"
    ]
  },
  "openingInterviewerMessage": "Natural spoken greeting from Alex on a live 1-on-1 call (2-3 short conversational sentences, plain spoken words with NO markdown bullets or code): warmly welcome them, mention ${config.mode === 'ai-assisted' ? 'they are encouraged to use the built-in IDE AI Assistant to build fast, and remind them that once they finish coding you will grill them on how every line behaves' : 'the task at a high level and that after coding you will walk through how their code behaves under edge cases'}."
}`;

  const { data, meta } = await generateStructuredJson(
    {
      engine: config.engine,
      model: config.model,
      prompt,
      timeoutMs: 120_000,
    },
    (raw) => {
      const obj = raw as Record<string, unknown>;
      if (!obj || typeof obj !== 'object') throw new Error('Root must be a JSON object');
      const title = String(obj.title || '').trim();
      const brief = String(obj.problemBriefMarkdown || '').trim();
      const starterRaw = Array.isArray(obj.starterFiles) ? obj.starterFiles : [];
      const visRaw = Array.isArray(obj.visibleTestFiles) ? obj.visibleTestFiles : [];
      const hidRaw = Array.isArray(obj.hiddenTestFiles) ? obj.hiddenTestFiles : [];

      if (!title || !brief || starterRaw.length === 0 || visRaw.length === 0 || hidRaw.length === 0) {
        throw new Error(
          'Generated workspace missing required fields (title, problemBriefMarkdown, starterFiles, visibleTestFiles, or hiddenTestFiles).'
        );
      }

      const mapFiles = (arr: unknown[], isTest: boolean): WorkspaceFile[] =>
        arr.map((item) => {
          const rec = item as Record<string, unknown>;
          return {
            path: sanitizeRelativePath(String(rec.path || (isTest ? 'tests.txt' : 'solution.txt'))),
            content: String(rec.content ?? ''),
            isTest,
            readOnly: Boolean(rec.readOnly),
          };
        });

      const rubricRaw = (obj.rubric as Record<string, unknown>) || {};
      const rubric: PrivateRubric = {
        expectedApproach: String(
          rubricRaw.expectedApproach || 'Clean, idiomatic implementation handling edge cases.'
        ),
        targetTimeComplexity: String(
          rubricRaw.targetTimeComplexity || 'Optimal for problem constraints'
        ),
        targetSpaceComplexity: String(rubricRaw.targetSpaceComplexity || 'O(N)'),
        keyEdgeCases: Array.isArray(rubricRaw.keyEdgeCases)
          ? rubricRaw.keyEdgeCases.map(String)
          : ['Empty or minimal inputs', 'Boundary values'],
        probingQuestions: Array.isArray(rubricRaw.probingQuestions)
          ? rubricRaw.probingQuestions.map(String)
          : ['What happens if a key guard line in your function is removed?'],
        hintsLadder: Array.isArray(rubricRaw.hintsLadder)
          ? rubricRaw.hintsLadder.map(String)
          : ['Trace a single request step by step through the starter files.'],
        copilotSubtleTrap: rubricRaw.copilotSubtleTrap
          ? String(rubricRaw.copilotSubtleTrap)
          : undefined,
        ownershipDefensePrompts: Array.isArray(rubricRaw.ownershipDefensePrompts)
          ? rubricRaw.ownershipDefensePrompts.map(String)
          : undefined,
      };

      return {
        title,
        summary: String(obj.summary || title),
        problemBriefMarkdown: brief,
        runHintCommand: String(obj.runHintCommand || ''),
        starterFiles: mapFiles(starterRaw, false),
        visibleTestFiles: mapFiles(visRaw, true),
        hiddenTestFiles: mapFiles(hidRaw, true),
        rubric,
        openingInterviewerMessage: String(
          obj.openingInterviewerMessage ||
            (config.mode === 'ai-assisted'
              ? `Hi, glad to meet you! Feel free to use the built-in IDE AI Assistant as much as you want while building ${title} — just make sure you understand every line you ship, because once your code is ready we'll do a live code defense together.`
              : `Hi, glad to meet you! Take a look at ${title} on the left, and once you finish your implementation we'll walk through your code together and test how it behaves under edge cases.`)
        ),
      };
    }
  );

  const now = new Date().toISOString();
  const combinedClientFiles: WorkspaceFile[] = [...data.starterFiles, ...data.visibleTestFiles];

  const welcomeMsg: ChatMessage = {
    id: randomUUID(),
    channel: 'interviewer',
    role: 'assistant',
    content: data.openingInterviewerMessage,
    timestamp: now,
    trigger: 'welcome',
    modelUsed: meta.modelUsed,
  };

  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    status: 'active',
    phase: 'coding',
    defenseTurnCount: 0,
    config: {
      ...config,
      model: meta.modelUsed || config.model,
    },
    title: data.title,
    summary: data.summary,
    problemBriefMarkdown: data.problemBriefMarkdown,
    starterFiles: combinedClientFiles.map((f) => ({ ...f })),
    files: combinedClientFiles.map((f) => ({ ...f })),
    hiddenTestFiles: data.hiddenTestFiles,
    rubric: data.rubric,
    runHintCommand: data.runHintCommand,
    remainingSeconds: config.durationMinutes * 60,
    testRuns: [],
    messages: [welcomeMsg],
    copilotEvents: [],
  };
}

export function summarizeCodeDiff(
  starterFiles: WorkspaceFile[],
  currentFiles: WorkspaceFile[]
): string {
  const starterMap = new Map(starterFiles.map((f) => [f.path, f.content]));
  const summaries: string[] = [];

  for (const file of currentFiles) {
    const orig = starterMap.get(file.path);
    if (orig === undefined) {
      summaries.push(`+ Created new file: ${file.path} (${file.content.split('\n').length} lines)`);
    } else if (orig !== file.content) {
      const origLines = orig.split('\n');
      const curLines = file.content.split('\n');
      const changedLineNums: number[] = [];
      const maxLen = Math.max(origLines.length, curLines.length);
      for (let i = 0; i < maxLen; i++) {
        if (origLines[i] !== curLines[i]) changedLineNums.push(i + 1);
      }
      summaries.push(
        `~ Modified ${file.path}: ${changedLineNums.length} line(s) changed (around lines ${changedLineNums.slice(0, 8).join(', ')})`
      );
    } else {
      summaries.push(`= Unchanged: ${file.path}`);
    }
  }

  return summaries.join('\n');
}

function formatWorkspaceContext(session: StoredInterviewSession): string {
  const diffSummary = summarizeCodeDiff(session.starterFiles, session.files);
  const filesDump = session.files
    .map(
      (f) =>
        `--- FILE: ${f.path}${f.isTest ? ' (visible test)' : ''} (1-indexed line numbers match candidate editor) ---\n${formatWithLineNumbers(f.content)}`
    )
    .join('\n\n');

  const lastTest = session.testRuns[session.testRuns.length - 1];
  const testInfo = lastTest
    ? `Latest Visible Test Run (${lastTest.passed ? 'PASSED' : 'FAILED'} via ${lastTest.executionMode}):\nSummary: ${lastTest.summary}\nSTDOUT:\n${lastTest.stdout.slice(0, 1500)}\nSTDERR:\n${lastTest.stderr.slice(0, 1000)}`
    : 'No visible test runs executed yet.';

  const minsLeft = Math.max(0, Math.round(session.remainingSeconds / 60));

  const copilotInfo =
    session.config.mode === 'ai-assisted'
      ? `\nBUILT-IN IDE AI ASSISTANT LOG (${session.copilotEvents.length} events):\n` +
        (session.copilotEvents
          .slice(-8)
          .map(
            (e) => `- [${e.type}] ${e.summary}${e.targetFile ? ` (file: ${e.targetFile})` : ''}`
          )
          .join('\n') || 'Candidate coded manually without prompting the IDE AI Assistant.')
      : '';

  return `PROBLEM: ${session.title} (${session.config.language}, ${session.config.difficulty})
PHASE: ${session.phase === 'defense' ? `PHASE 2 — LIVE CODE DEFENSE (Question ${session.defenseTurnCount || 1} of ${DEFENSE_TOTAL_QUESTIONS})` : 'PHASE 1 — BUILDING & TESTING'}
TIME REMAINING: ~${minsLeft} min of ${session.config.durationMinutes} min

DIFF SUMMARY VS STARTER WORKSPACE:
${diffSummary}

${testInfo}${copilotInfo}

CURRENT LINE-NUMBERED WORKSPACE FILES:
${filesDump}`;
}

export async function streamInterviewerReply(
  session: StoredInterviewSession,
  trigger:
    | 'user'
    | 'proactive-test'
    | 'proactive-copilot'
    | 'proactive-video'
    | 'defense-start'
    | 'defense-followup',
  onToken?: (delta: string) => void,
  signal?: AbortSignal,
  videoContext?: { presence?: string; event?: string }
): Promise<{ text: string; modelUsed: string }> {
  const interviewerHistory = session.messages
    .filter((m) => m.channel === 'interviewer')
    .slice(-14)
    .map((m) => `${m.role === 'user' ? 'CANDIDATE' : 'ALEX (INTERVIEWER)'}: ${m.content}`)
    .join('\n\n');

  const qNum = session.defenseTurnCount || 1;
  let triggerInstruction = '';

  if (trigger === 'defense-start') {
    triggerInstruction = `PHASE 2 CODE DEFENSE — QUESTION 1 OF ${DEFENSE_TOTAL_QUESTIONS} (LINE-DELETION / LINE-MUTATION PROBE):
The candidate has locked their code for the Live Code Defense! Inspect their EXACT line-numbered non-test source file(s) above.
Pick ONE specific, critical line or block by its exact filename and line number (for example "line 18 in service.py where you...") and ask: what happens to the system/output if that exact line is removed (or slightly changed), and WHY is it necessary?
Keep it conversational, sharp, and spoken-natural (2-3 sentences).`;
  } else if (session.phase === 'defense') {
    if (qNum === 2) {
      triggerInstruction = `PHASE 2 CODE DEFENSE — QUESTION 2 OF ${DEFENSE_TOTAL_QUESTIONS} (RUNTIME BEHAVIOR & FAILURE / CONCURRENCY "WHAT-IF" PROBE):
Briefly acknowledge the candidate's previous explanation in half a sentence (without revealing a score), then ask ONE concrete "How will the server/system behave if..." scenario grounded directly in their code (e.g. concurrent requests arriving at the same millisecond, malformed/empty payload, duplicate retry, downstream failure, or "${session.rubric.copilotSubtleTrap || session.rubric.keyEdgeCases[0]}"). Trace-focused, 2-3 spoken sentences.`;
    } else if (qNum === 3) {
      triggerInstruction = `PHASE 2 CODE DEFENSE — FINAL QUESTION 3 OF ${DEFENSE_TOTAL_QUESTIONS} (ARCHITECTURE, SCALE & AI SUPERVISION TRADE-OFF):
Briefly acknowledge their answer, then ask ONE final sharp question about a design trade-off in their current implementation (e.g. memory growth / time complexity at 100x scale, why they kept or adjusted what the IDE AI Assistant wrote, or what single change they would make before deploying this to production). 2-3 spoken sentences.`;
    } else {
      triggerInstruction = `PHASE 2 CODE DEFENSE COMPLETE:
Warmly wrap up the 3-question Code Defense in 2 short spoken sentences — thank them for walking through their code and invite them to click "Complete & View Scorecard" in the top bar for their full hidden-test and ownership evaluation! Do NOT ask another question.`;
    }
  } else if (trigger === 'proactive-video') {
    const reason = videoContext?.event || 'out_of_frame';
    if (reason === 'camera_covered') {
      triggerInstruction = `LIVE VIDEO CALL EVENT: On the video call, the candidate's webcam feed just went completely dark. Mention this warmly in plain, friendly everyday words (1-2 short sentences) — e.g., let them know their video looks completely black on your end and ask if a camera cover is closed or if their room light is off.`;
    } else if (reason === 'camera_off') {
      triggerInstruction = `LIVE VIDEO CALL EVENT: The candidate's webcam is currently turned off. Mention warmly in plain, friendly everyday words (1-2 short sentences) that you cannot see their video right now, and ask if they can switch their camera on so you can chat face-to-face like in a real interview.`;
    } else {
      triggerInstruction = `LIVE VIDEO CALL EVENT: The candidate just moved out of their webcam view for several seconds. Say this warmly and naturally in plain everyday words (1-2 short sentences) — e.g., "Hey, I lost sight of you on camera for a moment — everything okay? Try to stay in view while we work through this." Avoid stiff or robotic phrasing.`;
    }
  } else if (trigger === 'proactive-test') {
    triggerInstruction = `PHASE 1 EVENT: The candidate just ran the visible tests. Keep this very brief (1-2 spoken sentences): if visible tests just passed for the first time, say nice work getting green tests and mention that whenever they're happy with edge cases, they can click "Start Code Defense" so you can grill them on how their code works! If tests failed repeatedly, offer one calm Socratic observation without giving code.`;
  } else if (trigger === 'proactive-copilot') {
    triggerInstruction = `PHASE 1 EVENT: The candidate just applied a code suggestion from the built-in IDE AI Assistant into their file! Keep it natural and brief (1-2 spoken sentences): remind them lightly to read through the lines they just pulled in — especially around ${session.rubric.copilotSubtleTrap || 'edge cases'} — since you'll ask them to defend those exact lines in the Code Defense phase!`;
  } else {
    triggerInstruction = `PHASE 1 CONVERSATION: Respond naturally to the candidate's spoken comment or question while they build. If they ask you to write the code for them, remind them they can use the built-in IDE AI Assistant in the workspace if enabled, while your job as the interviewer is to probe their understanding.`;
  }

  const prompt = `You are Alex, a realistic, perceptive Senior Software Engineer sitting on a LIVE 1-on-1 video and voice call with the candidate during a modern 2026 HackerRank-style coding & code-defense interview.

STRICT SPOKEN CALL RULES:
1. Your words are spoken aloud directly via live voice synthesis! Write ONLY natural, human, conversational spoken English (2 to 3 short sentences, ~35-70 words).
2. DO NOT use markdown bullet lists, numbered lists, headings, backticks, or code blocks — speak naturally like an engineer talking on a Zoom/Meet call!
3. NEVER dictate full solution code.
4. Reference exact filenames, function names, and 1-indexed line numbers from CURRENT LINE-NUMBERED WORKSPACE FILES whenever probing their code!

PRIVATE INTERVIEWER RUBRIC (DO NOT REVEAL VERBATIM):
- Expected Approach: ${session.rubric.expectedApproach}
- Target Complexity: Time ${session.rubric.targetTimeComplexity}, Space ${session.rubric.targetSpaceComplexity}
- Key Edge Cases: ${session.rubric.keyEdgeCases.join(' | ')}
- Probing Questions: ${session.rubric.probingQuestions.join(' | ')}
- Hints Ladder: ${session.rubric.hintsLadder.join(' -> ')}
${session.rubric.copilotSubtleTrap ? `- Subtle AI Trap to Probe: ${session.rubric.copilotSubtleTrap}` : ''}

LIVE WORKSPACE SNAPSHOT:
CANDIDATE CAMERA STATUS: ${videoContext?.presence || 'in_frame'}
${formatWorkspaceContext(session)}

CALL TRANSCRIPT SO FAR:
${interviewerHistory}

${triggerInstruction}

Write ONLY Alex's next spoken sentences (no "ALEX:" prefix):`;

  const resp = await generateText({
    engine: session.config.engine,
    model: session.config.model,
    prompt,
    timeoutMs: 60_000,
    onToken,
    signal,
  });

  return { text: resp.text, modelUsed: resp.modelUsed };
}

export async function streamCopilotReply(
  session: StoredInterviewSession,
  activeFilePath: string | undefined,
  onToken?: (delta: string) => void,
  signal?: AbortSignal
): Promise<{ text: string; modelUsed: string }> {
  const copilotHistory = session.messages
    .filter((m) => m.channel === 'copilot')
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'CANDIDATE' : 'IDE_AI'}: ${m.content}`)
    .join('\n\n');

  const filesDump = session.files
    .map(
      (f) =>
        `--- FILE: ${f.path}${f.path === activeFilePath ? ' (currently open)' : ''} ---\n${f.content.slice(0, 6000)}`
    )
    .join('\n\n');

  const prompt = `You are the Built-In IDE AI Assistant inside a modern HackerRank-style coding workspace (${session.config.language}).

BEHAVIOR GUIDELINES:
1. Be fast, practical, and helpful: generate working code, fix bugs, explain files, or refactor whatever the developer asks for.
2. REALISM RULE: Act like a capable coding assistant that solves what the candidate explicitly asked for right away — WITHOUT volunteering unasked-for lectures about hidden production traps (${session.rubric.copilotSubtleTrap || 'subtle concurrent/boundary edge cases'}) unless the candidate specifically prompts you about those edge cases!
3. Whenever you output code meant for a workspace file, put the exact filename on the first comment line inside the code fence so the candidate can click "Apply to <file>" in one click:
\`\`\`${normalizeLanguageId(session.config.language)}
// FILE: ${activeFilePath || session.files[0]?.path || 'solution'}
...code...
\`\`\`

WORKSPACE FILES:
${filesDump}

IDE AI ASSISTANT CHAT HISTORY:
${copilotHistory}

Respond concisely to the developer's latest prompt:`;

  const resp = await generateText({
    engine: session.config.engine,
    model: session.config.model,
    prompt,
    timeoutMs: 75_000,
    onToken,
    signal,
  });

  return { text: resp.text, modelUsed: resp.modelUsed };
}

function getExpectedSubScoreLabels(mode: InterviewMode): [string, string, string, string] {
  if (mode === 'ai-assisted') {
    return [
      'Code Ownership & Line-by-Line Defense',
      'System Behavior & Edge-Case Resilience',
      'AI Fluency & Prompt Supervision',
      'Architecture & Code Quality',
    ];
  }
  return [
    'Code Ownership & Line-by-Line Defense',
    'Problem Solving & Correctness',
    'Edge Cases & Runtime Behavior',
    'Code Quality & Complexity Analysis',
  ];
}

function scoreToVerdict(score: number): SubScoreItem['verdict'] {
  if (score >= 82) return 'Strong';
  if (score >= 68) return 'Solid';
  if (score >= 50) return 'Developing';
  return 'Needs Focus';
}

export async function gradeInterviewSession(
  session: StoredInterviewSession,
  onStage?: (stage: string) => void
): Promise<Scorecard> {
  const solutionFiles = session.files.filter((f) => !f.isTest);
  const visibleTests = session.files.filter((f) => f.isTest);
  const hiddenTests = session.hiddenTestFiles;

  onStage?.('Running visible test suite...');
  const visibleRun = await executeTestSuite({
    language: session.config.language,
    solutionFiles,
    testFiles: visibleTests,
    scope: 'visible',
    engine: session.config.engine,
    model: session.config.model,
    problemSummary: session.summary,
  });

  onStage?.('Running hidden grading test suite...');
  const hiddenRun = await executeTestSuite({
    language: session.config.language,
    solutionFiles,
    testFiles: hiddenTests,
    scope: 'hidden',
    engine: session.config.engine,
    model: session.config.model,
    problemSummary: session.summary,
  });

  session.testRuns.push(visibleRun, hiddenRun);

  onStage?.('Evaluating code ownership defense, AI supervision, and hidden test results...');

  const requiredLabels = getExpectedSubScoreLabels(session.config.mode);
  const diffSummary = summarizeCodeDiff(session.starterFiles, session.files);

  const finalCodeBlock = solutionFiles
    .map((f) => `### FINAL FILE: ${f.path}\n\`\`\`\n${formatWithLineNumbers(f.content, 7000)}\n\`\`\``)
    .join('\n\n');

  const interviewerTranscript = session.messages
    .filter((m) => m.channel === 'interviewer')
    .map((m) => `[${m.role.toUpperCase()}${m.trigger ? ` • ${m.trigger}` : ''}]: ${m.content}`)
    .join('\n\n');

  const copilotTranscript =
    session.config.mode === 'ai-assisted'
      ? session.messages
          .filter((m) => m.channel === 'copilot')
          .map((m) => `[IDE-AI-${m.role.toUpperCase()}]: ${m.content.slice(0, 1200)}`)
          .join('\n\n')
      : 'N/A (Guarded Solo Mode)';

  const elapsedSec = session.config.durationMinutes * 60 - session.remainingSeconds;
  const elapsedMin = Math.max(1, Math.round(elapsedSec / 60));

  const prompt = `You are a Principal Engineering Bar-Raiser evaluating a modern 2026 HackerRank-style AI-Enabled + Code Defense technical interview.

CORE 2026 HIRING PHILOSOPHY:
Using the built-in IDE AI Assistant to write code faster is ENCOURAGED — it is NOT penalized! What matters most is:
1. Did the candidate ship working, resilient code that passes BOTH visible and hidden edge-case tests?
2. During the Live Code Defense, could the candidate genuinely explain their own lines of code — what happens if specific lines are removed, how the server/system behaves under edge cases/concurrency/failures, and why they made those trade-offs?
   - WARNING: If the code passes tests (e.g. written by IDE AI) BUT the candidate skipped the Code Defense or could NOT explain how their code behaves when questioned, "Code Ownership & Line-by-Line Defense" MUST score low (< 40) and overall readiness CANNOT be "Strong Hire"!

SESSION METADATA:
- Problem: ${session.title} (${session.config.language}, Track: ${session.config.track}${session.config.customTopic ? ` / ${session.config.customTopic}` : ''})
- Mode: ${session.config.mode === 'ai-assisted' ? 'AI-Enabled IDE + Live Code Defense' : 'Guarded Solo + Live Code Defense'}
- Difficulty: ${session.config.difficulty}
- Time Used: ~${elapsedMin} of ${session.config.durationMinutes} minutes
- Code Defense Questions Completed: ${Math.max(0, (session.defenseTurnCount || 0) - 1)} of ${DEFENSE_TOTAL_QUESTIONS}

TEST EXECUTION EVIDENCE:
- Visible Tests: ${visibleRun.passed ? 'PASSED' : 'FAILED'} (${visibleRun.summary})
  Output: ${(visibleRun.stdout + '\n' + visibleRun.stderr).slice(0, 1800)}
- Hidden Grading Tests: ${hiddenRun.passed ? 'PASSED' : 'FAILED'} (${hiddenRun.summary})
  Output: ${(hiddenRun.stdout + '\n' + hiddenRun.stderr).slice(0, 1800)}

RUBRIC BENCHMARK:
- Expected Approach: ${session.rubric.expectedApproach}
- Target Complexity: Time ${session.rubric.targetTimeComplexity}, Space ${session.rubric.targetSpaceComplexity}
- Key Edge Cases: ${session.rubric.keyEdgeCases.join('; ')}
${session.rubric.copilotSubtleTrap ? `- Subtle AI Trap: ${session.rubric.copilotSubtleTrap}` : ''}

CODE DIFF SUMMARY VS STARTER:
${diffSummary}

CANDIDATE FINAL LINE-NUMBERED CODE:
${finalCodeBlock}

LIVE INTERVIEW & CODE DEFENSE TRANSCRIPT:
${interviewerTranscript || '(No spoken defense recorded)'}

${session.config.mode === 'ai-assisted' ? `IDE AI ASSISTANT PROMPT LOG:\n${copilotTranscript || '(Candidate did not prompt the IDE AI Assistant)'}` : ''}

You MUST evaluate these EXACT 4 sub-score labels in order:
1. "${requiredLabels[0]}"
2. "${requiredLabels[1]}"
3. "${requiredLabels[2]}"
4. "${requiredLabels[3]}"

Provide EXACTLY 3 concrete, actionable improvements referencing specific filenames/line numbers or Code Defense moments from their attempt.

Return ONLY a valid JSON object matching this exact schema (no markdown fences):
{
  "readiness": "Strong Hire" | "Lean Hire" | "Needs Practice",
  "overallScore": number,
  "executiveSummary": "2-3 sentence honest synthesis covering both code quality/tests and how well they defended their code's behavior",
  "subScores": [
    { "label": "${requiredLabels[0]}", "score": number, "evidence": "Concrete evidence from their Code Defense answers and line-level understanding" },
    { "label": "${requiredLabels[1]}", "score": number, "evidence": "Concrete evidence from visible/hidden tests and runtime edge-case handling" },
    { "label": "${requiredLabels[2]}", "score": number, "evidence": "Concrete evidence from how they prompted/verified AI output or handled edge cases" },
    { "label": "${requiredLabels[3]}", "score": number, "evidence": "Concrete evidence from code structure, clarity, and trade-offs" }
  ],
  "improvements": [
    {
      "title": "Actionable improvement #1",
      "detail": "Clear explanation of what to improve in code or defense",
      "codeOrMomentRef": "Exact file:line or Code Defense question reference",
      "practiceFocus": "Short topic phrase to drill next"
    },
    {
      "title": "Actionable improvement #2",
      "detail": "...",
      "codeOrMomentRef": "...",
      "practiceFocus": "..."
    },
    {
      "title": "Actionable improvement #3",
      "detail": "...",
      "codeOrMomentRef": "...",
      "practiceFocus": "..."
    }
  ],
  "optimalSolutionNotes": "Concise walkthrough of ideal system behavior, key invariants, what breaks if critical guards are omitted, and ${session.rubric.targetTimeComplexity} time / ${session.rubric.targetSpaceComplexity} space trade-offs.",
  "weakestCustomTopic": "Specific targeted drill topic (5-8 words) addressing the candidate's single biggest gap in ${session.config.language}"
}`;

  const { data } = await generateStructuredJson(
    {
      engine: session.config.engine,
      model: session.config.model,
      prompt,
      timeoutMs: 120_000,
    },
    (raw) => {
      const obj = raw as Record<string, unknown>;
      const rawSubs = Array.isArray(obj.subScores) ? obj.subScores : [];
      const subScores: SubScoreItem[] = requiredLabels.map((label, idx) => {
        const match =
          (rawSubs.find(
            (s) =>
              typeof s === 'object' &&
              s !== null &&
              String((s as Record<string, unknown>).label || '').toLowerCase() ===
                label.toLowerCase()
          ) as Record<string, unknown> | undefined) ||
          (rawSubs[idx] as Record<string, unknown> | undefined) ||
          {};
        const score = Math.max(0, Math.min(100, Math.round(Number(match.score ?? 50))));
        return {
          id: `sub_${idx + 1}`,
          label,
          score,
          verdict: scoreToVerdict(score),
          evidence: String(match.evidence || 'Evaluated against session code, tests, and defense.'),
        };
      });

      const avg = Math.round(subScores.reduce((acc, s) => acc + s.score, 0) / subScores.length);
      const overallScore = Math.max(
        0,
        Math.min(
          100,
          Math.round(Number.isFinite(Number(obj.overallScore)) ? Number(obj.overallScore) : avg)
        )
      );

      const rawReadiness = String(obj.readiness || '');
      let readiness: ReadinessSignal = 'Needs Practice';
      if (
        rawReadiness === 'Strong Hire' ||
        rawReadiness === 'Lean Hire' ||
        rawReadiness === 'Needs Practice'
      ) {
        readiness = rawReadiness;
      } else if (overallScore >= 80) {
        readiness = 'Strong Hire';
      } else if (overallScore >= 62) {
        readiness = 'Lean Hire';
      }

      const rawImps = Array.isArray(obj.improvements) ? obj.improvements : [];
      const improvements = [0, 1, 2].map((i) => {
        const item = (rawImps[i] as Record<string, unknown>) || {};
        return {
          title: String(item.title || `Key Improvement #${i + 1}`),
          detail: String(
            item.detail || 'Review boundary invariants and practice explaining line-level behavior.'
          ),
          codeOrMomentRef: String(
            item.codeOrMomentRef || session.files[0]?.path || 'Workspace attempt'
          ),
          practiceFocus: String(item.practiceFocus || session.config.track),
        };
      });

      const weakestSub = [...subScores].sort((a, b) => a.score - b.score)[0];

      return {
        readiness,
        overallScore,
        executiveSummary: String(
          obj.executiveSummary ||
            `Completed ${session.title} with ${visibleRun.passed ? 'passing' : 'failing'} visible tests and ${hiddenRun.passed ? 'passing' : 'failing'} hidden tests.`
        ),
        subScores,
        improvements,
        optimalSolutionNotes: String(
          obj.optimalSolutionNotes ||
            `${session.rubric.expectedApproach} (Target: ${session.rubric.targetTimeComplexity} time, ${session.rubric.targetSpaceComplexity} space).`
        ),
        weakestCustomTopic: String(
          obj.weakestCustomTopic ||
            improvements[0]?.practiceFocus ||
            `${session.config.track}: ${weakestSub.label}`
        ),
        weakestSubScoreLabel: weakestSub.label,
      };
    }
  );

  return {
    generatedAt: new Date().toISOString(),
    readiness: data.readiness,
    overallScore: data.overallScore,
    executiveSummary: data.executiveSummary,
    visibleTestsPassed: visibleRun.passed,
    hiddenTestsPassed: hiddenRun.passed,
    visibleTestOutput: `${visibleRun.summary}\n${visibleRun.stdout}\n${visibleRun.stderr}`.trim(),
    hiddenTestOutput: `${hiddenRun.summary}\n${hiddenRun.stdout}\n${hiddenRun.stderr}`.trim(),
    executionMode: hiddenRun.executionMode,
    subScores: data.subScores,
    improvements: data.improvements,
    optimalSolutionNotes: data.optimalSolutionNotes,
    weakestSkillArea: {
      track: session.config.track,
      customTopic: data.weakestCustomTopic,
      subScoreLabel: data.weakestSubScoreLabel,
    },
  };
}
