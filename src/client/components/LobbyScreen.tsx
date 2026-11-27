import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Clock,
  Code2,
  Cpu,
  History,
  Loader2,
  Play,
  Plus,
  Settings2,
  Target,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  DifficultyLevel,
  DurationMinutes,
  EngineId,
  EnvironmentReport,
  InterviewMode,
  InterviewSession,
  SessionConfig,
  SessionSummaryItem,
} from '../../shared/types';
import { api } from '../api';

interface LobbyScreenProps {
  env: EnvironmentReport;
  sessions: SessionSummaryItem[];
  prefill: Partial<SessionConfig> | null;
  onClearPrefill: () => void;
  onOpenSetup: () => void;
  onSessionStarted: (session: InterviewSession) => void;
  onOpenExistingSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
}

const PRESET_LANGUAGES = [
  'Python',
  'TypeScript',
  'JavaScript',
  'Java',
  'C++',
  'Go',
  'Rust',
  'SQL',
  'C#',
];

const SKILL_TRACKS = [
  { id: 'Backend & APIs', desc: 'Endpoints, rate limiters, caching, idempotency, retries' },
  { id: 'Debugging & Bug Fixing', desc: 'Diagnose and fix broken multi-file production services' },
  { id: 'Concurrency & Systems', desc: 'Async coordination, race conditions, queues, locks' },
  { id: 'SQL & Data', desc: 'Joins, window functions, aggregations, pipelines' },
  { id: 'Frontend & UI Logic', desc: 'State machines, async race handling, client stores' },
  { id: 'DSA & Algorithms', desc: 'Core data structures, complexity, invariants' },
];

const DIFFICULTIES: Array<{ id: DifficultyLevel; label: string; sub: string }> = [
  { id: 'intern', label: 'Intern / Fresher', sub: 'University & New Grad' },
  { id: 'sde1', label: 'SDE-1', sub: 'Early-Career (0 to 2 yrs)' },
  { id: 'sde2', label: 'SDE-2', sub: 'Mid-Level (2 to 5 yrs)' },
  { id: 'senior', label: 'Senior', sub: 'High Bar & Trade-offs' },
];

const DURATIONS: DurationMinutes[] = [20, 30, 45];

const GENERATION_STEPS = [
  'Designing original problem brief and constraints...',
  'Scaffolding starter files inside local sandbox...',
  'Writing self-contained visible and hidden test suites...',
  'Preparing spoken interviewer greeting and rubric...',
];

function matchRuntimeStatus(language: string, env: EnvironmentReport) {
  const lower = language.trim().toLowerCase();
  return env.runtimes.find((r) => {
    if (r.id === lower) return true;
    if (lower === 'c++' && r.id === 'cpp') return true;
    if (lower === 'c#' && r.id === 'csharp') return true;
    if (lower.includes('sql') && r.id === 'sql') return true;
    return r.label.toLowerCase().startsWith(lower);
  });
}

export function LobbyScreen({
  env,
  sessions,
  prefill,
  onClearPrefill,
  onOpenSetup,
  onSessionStarted,
  onOpenExistingSession,
  onDeleteSession,
}: LobbyScreenProps) {
  const readyEngines = useMemo(() => env.engines.filter((e) => e.installed), [env.engines]);
  const initialEngine: EngineId =
    prefill?.engine || env.defaultEngine || readyEngines[0]?.id || 'opencode';

  const [mode, setMode] = useState<InterviewMode>(prefill?.mode || 'ai-assisted');
  const [language, setLanguage] = useState<string>(prefill?.language || 'Python');
  const [customLangMode, setCustomLangMode] = useState<boolean>(
    Boolean(prefill?.language && !PRESET_LANGUAGES.includes(prefill.language))
  );
  const [customLangInput, setCustomLangInput] = useState<string>(
    prefill?.language && !PRESET_LANGUAGES.includes(prefill.language) ? prefill.language : ''
  );
  const [track, setTrack] = useState<string>(prefill?.track || SKILL_TRACKS[0].id);
  const [customTopic, setCustomTopic] = useState<string>(prefill?.customTopic || '');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(prefill?.difficulty || 'sde1');
  const [durationMinutes, setDurationMinutes] = useState<DurationMinutes>(
    prefill?.durationMinutes || 30
  );
  const [engine, setEngine] = useState<EngineId>(initialEngine);
  const [model, setModel] = useState<string>(() => {
    const found = env.engines.find((e) => e.id === initialEngine);
    return prefill?.model || found?.recommendedModel || '';
  });

  const [generating, setGenerating] = useState(false);
  const [genStepIdx, setGenStepIdx] = useState(0);
  const [genElapsed, setGenElapsed] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);

  useEffect(() => {
    if (!prefill) return;
    if (prefill.mode) setMode(prefill.mode);
    if (prefill.language) {
      if (PRESET_LANGUAGES.includes(prefill.language)) {
        setCustomLangMode(false);
        setLanguage(prefill.language);
      } else {
        setCustomLangMode(true);
        setCustomLangInput(prefill.language);
        setLanguage(prefill.language);
      }
    }
    if (prefill.track) setTrack(prefill.track);
    if (prefill.customTopic !== undefined) setCustomTopic(prefill.customTopic);
    if (prefill.difficulty) setDifficulty(prefill.difficulty);
    if (prefill.durationMinutes) setDurationMinutes(prefill.durationMinutes);
  }, [prefill]);

  const selectedEngineObj = env.engines.find((e) => e.id === engine);
  useEffect(() => {
    if (selectedEngineObj && (!model || !selectedEngineObj.models.includes(model))) {
      setModel(selectedEngineObj.recommendedModel || selectedEngineObj.models[0] || '');
    }
  }, [engine, selectedEngineObj, model]);

  useEffect(() => {
    if (!generating) {
      setGenStepIdx(0);
      setGenElapsed(0);
      return;
    }
    const timer = setInterval(() => {
      setGenElapsed((s) => s + 1);
      setGenStepIdx((idx) => (idx < GENERATION_STEPS.length - 1 ? idx + 1 : idx));
    }, 4500);
    return () => clearInterval(timer);
  }, [generating]);

  const effectiveLanguage = (customLangMode ? customLangInput : language).trim() || 'Python';
  const matchedRt = matchRuntimeStatus(effectiveLanguage, env);

  const completedSessions = sessions.filter(
    (s) => s.status === 'completed' && s.overallScore !== undefined
  );
  const avgScore = completedSessions.length
    ? Math.round(
        completedSessions.reduce((acc, s) => acc + (s.overallScore || 0), 0) /
          completedSessions.length
      )
    : null;
  const bestScore = completedSessions.length
    ? Math.max(...completedSessions.map((s) => s.overallScore || 0))
    : null;

  const handleLaunch = async () => {
    if (!env.hasReadyEngine) {
      onOpenSetup();
      return;
    }
    setGenError(null);
    setGenerating(true);
    try {
      const { session } = await api.createSession({
        language: effectiveLanguage,
        track,
        customTopic: customTopic.trim() || undefined,
        mode,
        difficulty,
        durationMinutes,
        engine,
        model: model || undefined,
      });
      onClearPrefill();
      onSessionStarted(session);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f9fc] text-slate-900">
      {/* Top Navigation Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-700 text-white">
              <Code2 className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-base font-bold tracking-tight text-slate-900">
                  OpenRound Studio
                </span>
                <span className="rounded-full border border-green-200 bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                  $0 Free • Local-First
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Live 1-on-1 camera &amp; hands-free voice AI coding interviews on your own laptop
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSetup}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <Settings2 className="h-4 w-4 text-blue-700" />
            Engines &amp; Compilers ({env.engines.filter((e) => e.ready).length} ready)
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-7">
        {/* Targeted Weak-Area Prefill Notice */}
        {prefill?.customTopic && (
          <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
            <div className="flex items-center gap-2.5">
              <Target className="h-4 w-4 shrink-0 text-blue-700" />
              <span>
                <strong>Targeted Weak-Area Practice Ready:</strong> Pre-configured for{' '}
                <span className="underline decoration-blue-400">{prefill.customTopic}</span> in{' '}
                {effectiveLanguage}.
              </span>
            </div>
            <button
              type="button"
              onClick={onClearPrefill}
              aria-label="Clear targeted topic prefill"
              className="rounded-md p-1.5 text-blue-800 transition hover:bg-blue-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="grid items-start gap-8 lg:grid-cols-12">
          {/* LEFT: Interview Configuration Surface (8 cols) */}
          <section
            aria-labelledby="session-setup-heading"
            className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-8"
          >
            <div className="px-6 py-5">
              <h1 id="session-setup-heading" className="text-lg font-bold text-slate-900">
                Configure Practice Session
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                Every session generates a fresh problem, local starter codebase, visible and hidden
                tests, and a live spoken interviewer call at zero cost.
              </p>
            </div>

            {/* Interview Format */}
            <div className="px-6 py-5">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">Interview format</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setMode('ai-assisted')}
                  aria-pressed={mode === 'ai-assisted'}
                  className={`rounded-lg border p-4 text-left transition ${
                    mode === 'ai-assisted'
                      ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Bot className="h-4 w-4 text-blue-700" />
                      2-Round: AI Coding + Live Q&amp;A
                    </span>
                    <span className="rounded bg-blue-100/80 px-2 py-0.5 text-[11px] font-semibold text-blue-900">
                      2026 Industry Default
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    <strong>Round 1 (Coding):</strong> Solve in a LeetCode-style IDE with a built-in
                    AI Code Assistant. <strong>Round 2 (Live Q&amp;A):</strong> Submit your code and
                    answer 3 spoken questions defending exact lines and edge cases.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('interviewer')}
                  aria-pressed={mode === 'interviewer'}
                  className={`rounded-lg border p-4 text-left transition ${
                    mode === 'interviewer'
                      ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Video className="h-4 w-4 text-slate-700" />
                      2-Round: Solo Coding + Live Q&amp;A
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      No IDE AI
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    <strong>Round 1 (Coding):</strong> Write and test code solo without an in-editor
                    AI assistant. <strong>Round 2 (Live Q&amp;A):</strong> Submit your code and
                    complete the 3-question spoken Code Q&amp;A round.
                  </p>
                </button>
              </div>
            </div>

            {/* Programming Language */}
            <div className="px-6 py-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Programming language</h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                    matchedRt?.installed
                      ? 'border-green-200 bg-green-50 text-green-800'
                      : 'border-blue-200 bg-blue-50 text-blue-800'
                  }`}
                >
                  <Cpu className="h-3.5 w-3.5" />
                  {matchedRt?.installed
                    ? `Local Native Runner (${matchedRt.version})`
                    : `AI-Verified Execution Fallback (${effectiveLanguage})`}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {PRESET_LANGUAGES.map((lang) => {
                  const active = !customLangMode && language === lang;
                  return (
                    <button
                      key={lang}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setCustomLangMode(false);
                        setLanguage(lang);
                      }}
                      className={`min-h-9 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      {lang}
                    </button>
                  );
                })}

                <button
                  type="button"
                  aria-pressed={customLangMode}
                  onClick={() => setCustomLangMode(true)}
                  className={`inline-flex min-h-9 items-center gap-1 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
                    customLangMode
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-dashed border-slate-300 bg-slate-50 text-slate-700 hover:border-slate-400 hover:text-slate-900'
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Custom Language
                </button>
              </div>

              {customLangMode && (
                <div className="mt-3">
                  <label htmlFor="custom-lang-input" className="sr-only">
                    Custom programming language
                  </label>
                  <input
                    id="custom-lang-input"
                    type="text"
                    value={customLangInput}
                    onChange={(e) => setCustomLangInput(e.target.value)}
                    placeholder="Type any language (e.g. Kotlin, Swift, Elixir, Scala, Ruby, Zig)..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-500 focus:border-blue-700 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* Skill Track & Custom Focus */}
            <div className="px-6 py-5">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Skill track &amp; optional topic focus
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {SKILL_TRACKS.map((t) => {
                  const active = track === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTrack(t.id)}
                      className={`rounded-lg border p-3 text-left transition ${
                        active
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900">{t.id}</div>
                      <div className="mt-0.5 text-[11px] text-slate-600">{t.desc}</div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3">
                <label htmlFor="custom-topic-input" className="mb-1 block text-xs font-medium text-slate-700">
                  Specific topic or scenario (optional)
                </label>
                <input
                  id="custom-topic-input"
                  type="text"
                  value={customTopic}
                  onChange={(e) => setCustomTopic(e.target.value)}
                  placeholder='e.g. "FastAPI async race bugs", "Java multithreading", "LRU cache with TTL", "SQL cohort retention"'
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-500 focus:border-blue-700 focus:outline-none"
                />
              </div>
            </div>

            {/* Difficulty, Duration & Free AI Engine */}
            <div className="grid gap-5 px-6 py-5 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <h2 className="mb-2 text-sm font-semibold text-slate-900">Difficulty</h2>
                <div className="grid grid-cols-2 gap-2">
                  {DIFFICULTIES.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={difficulty === d.id}
                      onClick={() => setDifficulty(d.id)}
                      className={`rounded-lg border px-3 py-2 text-left transition ${
                        difficulty === d.id
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900">{d.label}</div>
                      <div className="truncate text-[11px] text-slate-600">{d.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-3">
                <h2 className="mb-2 text-sm font-semibold text-slate-900">Duration</h2>
                <div className="grid grid-cols-3 gap-1.5">
                  {DURATIONS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      aria-pressed={durationMinutes === mins}
                      onClick={() => setDurationMinutes(mins)}
                      className={`min-h-10 rounded-lg border py-2 text-center text-xs font-semibold tabular-nums transition ${
                        durationMinutes === mins
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>
                <p className="mt-2 flex items-center gap-1 text-[11px] text-slate-600">
                  <Clock className="h-3.5 w-3.5" /> Timed live studio
                </p>
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="engine-select" className="mb-2 block text-sm font-semibold text-slate-900">
                  Subscription / Free AI CLI
                </label>
                <div className="space-y-2">
                  <select
                    id="engine-select"
                    value={engine}
                    onChange={(e) => setEngine(e.target.value as EngineId)}
                    className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-blue-700 focus:outline-none"
                  >
                    {env.engines.map((e) => (
                      <option key={e.id} value={e.id} disabled={!e.installed}>
                        {e.name} {e.ready ? '✓' : e.installed ? '(Sign-in needed)' : '(Not installed)'}
                      </option>
                    ))}
                  </select>

                  {selectedEngineObj && selectedEngineObj.models.length > 0 && (
                    <div>
                      <label htmlFor="model-select" className="sr-only">
                        Subscription or Free AI model
                      </label>
                      <select
                        id="model-select"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        className="min-h-9 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-700 focus:outline-none"
                      >
                        {selectedEngineObj.models.map((m) => (
                          <option key={m} value={m}>
                            {m} (No API Credits)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Footer Action / Generation Progress */}
            <div className="bg-slate-50/70 px-6 py-5">
              {genError && (
                <div className="mb-4 overflow-hidden rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-900">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                    <div className="min-w-0 flex-1 space-y-1 break-words">
                      <div className="font-semibold">Workspace Generation Interrupted</div>
                      <p className="break-words text-red-800">{genError}</p>
                      <p className="text-red-700">
                        Free models occasionally hit brief rate limits. Click Start again or choose
                        another free model above.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {generating ? (
                <div className="rounded-lg border border-blue-200 bg-white p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2.5 text-sm font-semibold text-blue-800">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Building Custom {effectiveLanguage} Interview Workspace...
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                      {genElapsed}s
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {GENERATION_STEPS.map((stepText, idx) => (
                      <div
                        key={stepText}
                        className={`flex items-center gap-2 text-xs ${
                          idx < genStepIdx
                            ? 'font-medium text-green-700'
                            : idx === genStepIdx
                              ? 'font-semibold text-slate-900'
                              : 'text-slate-500'
                        }`}
                      >
                        <span className="font-mono">
                          {idx < genStepIdx ? '✓' : idx === genStepIdx ? '●' : '○'}
                        </span>
                        <span>{stepText}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleLaunch}
                  className="flex min-h-12 w-full items-center justify-center gap-2.5 rounded-lg bg-blue-700 px-6 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-800"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Start {durationMinutes}-Min Live Interview ({effectiveLanguage})
                </button>
              )}
            </div>
          </section>

          {/* RIGHT: Local Practice History & Progress (4 cols) */}
          <aside
            aria-labelledby="history-heading"
            className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-4"
          >
            <div className="flex items-center justify-between px-5 py-4">
              <h2 id="history-heading" className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <History className="h-4 w-4 text-blue-700" />
                Practice History
              </h2>
              <span className="text-xs font-medium text-slate-600 tabular-nums">
                {sessions.length} local
              </span>
            </div>

            {/* Summary Strip */}
            <div className="grid grid-cols-3 divide-x divide-slate-200 bg-slate-50/70 text-center">
              <div className="px-3 py-3">
                <div className="text-lg font-bold text-slate-900 tabular-nums">
                  {completedSessions.length}
                </div>
                <div className="text-[11px] font-medium text-slate-600">Graded</div>
              </div>
              <div className="px-3 py-3">
                <div className="text-lg font-bold text-blue-700 tabular-nums">
                  {avgScore !== null ? avgScore : '—'}
                </div>
                <div className="text-[11px] font-medium text-slate-600">Avg Score</div>
              </div>
              <div className="px-3 py-3">
                <div className="text-lg font-bold text-green-700 tabular-nums">
                  {bestScore !== null ? bestScore : '—'}
                </div>
                <div className="text-[11px] font-medium text-slate-600">Best Score</div>
              </div>
            </div>

            {sessions.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-semibold text-slate-800">No sessions recorded yet</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Choose any language and skill track on the left to start your first live 1-on-1
                  practice interview. Your scorecards will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="max-h-[560px] divide-y divide-slate-200 overflow-y-auto">
                {sessions.map((s) => {
                  const badgeColor =
                    s.readiness === 'Strong Hire'
                      ? 'border-green-200 bg-green-50 text-green-800'
                      : s.readiness === 'Lean Hire'
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : s.status === 'completed'
                          ? 'border-red-200 bg-red-50 text-red-800'
                          : 'border-blue-200 bg-blue-50 text-blue-800';

                  return (
                    <div
                      key={s.id}
                      className="flex items-start justify-between gap-2 px-5 py-4 transition hover:bg-slate-50"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenExistingSession(s.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-sm font-semibold text-slate-900 hover:text-blue-700">
                          {s.title}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-800">
                            {s.config.language}
                          </span>
                          <span>•</span>
                          <span>
                            {s.config.mode === 'ai-assisted' ? 'AI-Assisted' : 'Solo Call'}
                          </span>
                          <span>•</span>
                          <span className="uppercase">{s.config.difficulty}</span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${badgeColor}`}
                          >
                            {s.status === 'completed'
                              ? `${s.readiness} • ${s.overallScore}/100`
                              : 'In Progress • Resume'}
                          </span>
                          <span className="text-[11px] text-slate-600 tabular-nums">
                            {new Date(s.createdAt).toLocaleDateString()}
                          </span>
                        </div>

                        {s.weakestSubScore && (
                          <div className="mt-1.5 text-[11px] text-slate-600">
                            Weakest area: <strong className="font-medium text-slate-800">{s.weakestSubScore}</strong>
                          </div>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteSession(s.id)}
                        aria-label={`Delete session ${s.title}`}
                        className="rounded-md p-2 text-slate-500 transition hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}
