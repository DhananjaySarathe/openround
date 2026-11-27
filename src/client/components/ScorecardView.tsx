import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Repeat,
  XCircle,
} from 'lucide-react';
import type { InterviewSession, SessionConfig } from '../../shared/types';
import { MarkdownView } from '../utils/markdown';

interface ScorecardViewProps {
  session: InterviewSession;
  onBackToLobby: () => void;
  onPracticeWeakArea: (prefill: Partial<SessionConfig>) => void;
}

function buildMarkdownReport(session: InterviewSession): string {
  const sc = session.scorecard!;
  const lines: string[] = [
    `# OpenRound Interview Scorecard: ${session.title}`,
    ``,
    `- **Date:** ${new Date(sc.generatedAt).toLocaleString()}`,
    `- **Language:** ${session.config.language}`,
    `- **Skill Track:** ${session.config.track}${session.config.customTopic ? ` (${session.config.customTopic})` : ''}`,
    `- **Interview Mode:** ${session.config.mode === 'ai-assisted' ? 'AI-Assisted Multi-File Coding Round' : 'AI Interviewer Mode'}`,
    `- **Difficulty:** ${session.config.difficulty.toUpperCase()}`,
    `- **Readiness Signal:** **${sc.readiness}**`,
    `- **Overall Score:** **${sc.overallScore} / 100**`,
    `- **Visible Tests:** ${sc.visibleTestsPassed ? 'PASSED' : 'FAILED'}`,
    `- **Hidden Grading Tests:** ${sc.hiddenTestsPassed ? 'PASSED' : 'FAILED'} (${sc.executionMode})`,
    ``,
    `## Executive Summary`,
    sc.executiveSummary,
    ``,
    ...(sc.cameraSummary
      ? [
          `## Webcam & Live Video Call Presence`,
          `- **Status:** ${sc.cameraSummary.verdictLabel} (${sc.cameraSummary.visiblePercent}% visible on camera, ${sc.cameraSummary.lightingLabel})`,
          `- **Feedback:** ${sc.cameraSummary.summaryNote}`,
          ``,
        ]
      : []),
    `## Structured Rubric Sub-Scores`,
    ...sc.subScores.map((s) => `- **${s.label}: ${s.score}/100 (${s.verdict})** • ${s.evidence}`),
    ``,
    `## Top 3 Specific Improvements`,
    ...sc.improvements.map(
      (imp, idx) =>
        `${idx + 1}. **${imp.title}** *(Ref: \`${imp.codeOrMomentRef}\`)*\n   ${imp.detail}\n   - *Next drill:* ${imp.practiceFocus}`
    ),
    ``,
    `## Optimal Solution & Complexity Notes`,
    sc.optimalSolutionNotes,
    ``,
  ];
  return lines.join('\n');
}

export function ScorecardView({
  session,
  onBackToLobby,
  onPracticeWeakArea,
}: ScorecardViewProps) {
  const [copiedMd, setCopiedMd] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const sc = session.scorecard;
  if (!sc) {
    return (
      <main className="mx-auto max-w-3xl p-8 text-center">
        <p className="text-slate-600">Scorecard unavailable for this session.</p>
        <button
          type="button"
          onClick={onBackToLobby}
          className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white"
        >
          Back to Lobby
        </button>
      </main>
    );
  }

  const signalStyle =
    sc.readiness === 'Strong Hire'
      ? {
          pill: 'border-green-300 bg-green-100 text-green-900',
          scoreText: 'text-green-700',
        }
      : sc.readiness === 'Lean Hire'
        ? {
            pill: 'border-amber-300 bg-amber-100 text-amber-900',
            scoreText: 'text-amber-700',
          }
        : {
            pill: 'border-red-300 bg-red-100 text-red-900',
            scoreText: 'text-red-700',
          };

  const handleDownloadMarkdown = () => {
    const md = buildMarkdownReport(session);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    a.href = url;
    a.download = `openround-scorecard-${slug}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyMarkdown = () => {
    navigator.clipboard.writeText(buildMarkdownReport(session));
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  return (
    <div className="min-h-screen bg-[#f7f9fc] text-slate-900">
      {/* Top Action Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <button
            type="button"
            onClick={onBackToLobby}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Interview Lobby
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
            >
              {copiedMd ? (
                <Check className="h-3.5 w-3.5 text-green-700" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedMd ? 'Copied Markdown' : 'Copy Markdown'}
            </button>

            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-blue-700" />
              Export as Markdown
            </button>

            <button
              type="button"
              onClick={() =>
                onPracticeWeakArea({
                  language: session.config.language,
                  track: sc.weakestSkillArea.track,
                  customTopic: sc.weakestSkillArea.customTopic,
                  mode: session.config.mode,
                  difficulty: session.config.difficulty,
                  durationMinutes: session.config.durationMinutes,
                  engine: session.config.engine,
                  model: session.config.model,
                })
              }
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-800"
            >
              <Repeat className="h-3.5 w-3.5" />
              Practice Weak Area Again
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-6 py-8">
        {/* Readiness Summary Surface */}
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  {session.title}
                </h1>
                <span
                  className={`rounded-full border px-3 py-0.5 text-xs font-bold ${signalStyle.pill}`}
                >
                  {sc.readiness}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-800">
                  {session.config.language}
                </span>
                <span>•</span>
                <span>
                  {session.config.mode === 'ai-assisted'
                    ? 'AI-Assisted Multi-File Round'
                    : 'AI Interviewer Mode'}
                </span>
                <span>•</span>
                <span className="uppercase">{session.config.difficulty}</span>
              </div>

              <p className="max-w-[70ch] text-sm leading-relaxed text-slate-700">
                {sc.executiveSummary}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    sc.visibleTestsPassed
                      ? 'border-green-200 bg-green-50 text-green-800'
                      : 'border-red-200 bg-red-50 text-red-800'
                  }`}
                >
                  {sc.visibleTestsPassed ? (
                    <CheckCircle2 className="h-4 w-4 text-green-700" />
                  ) : (
                    <XCircle className="h-4 w-4 text-red-700" />
                  )}
                  Visible Suite: {sc.visibleTestsPassed ? 'Passed' : 'Failed'}
                </span>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    sc.hiddenTestsPassed
                      ? 'border-green-200 bg-green-50 text-green-800'
                      : 'border-red-200 bg-red-50 text-red-800'
                  }`}
                >
                  {sc.hiddenTestsPassed ? (
                    <CheckCircle2 className="h-4 w-4 text-green-700" />
                  ) : (
                    <XCircle className="h-4 w-4 text-red-700" />
                  )}
                  Hidden Edge-Case Suite: {sc.hiddenTestsPassed ? 'Passed' : 'Failed'}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-7 py-5 text-center">
              <div
                className={`text-4xl font-extrabold tracking-tight tabular-nums ${signalStyle.scoreText}`}
              >
                {sc.overallScore}
                <span className="text-lg font-medium text-slate-500">/100</span>
              </div>
              <div className="mt-1 text-xs font-semibold text-slate-600">Overall Score</div>
            </div>
          </div>
        </section>

        {/* Four Structured Sub-Scores */}
        <section>
          <h2 className="mb-3 text-base font-semibold text-slate-900">
            {session.config.mode === 'ai-assisted'
              ? 'AI-Assisted Engineering Rubric Breakdown'
              : 'Technical Interview Rubric Breakdown'}
          </h2>
          <div className="grid divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:grid-cols-2 md:divide-x">
            {sc.subScores.map((sub) => {
              const barColor =
                sub.score >= 80
                  ? 'bg-green-600'
                  : sub.score >= 65
                    ? 'bg-blue-600'
                    : sub.score >= 50
                      ? 'bg-amber-600'
                      : 'bg-red-600';

              return (
                <div key={sub.id} className="p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{sub.label}</h3>
                    <div className="flex items-center gap-2">
                      <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {sub.verdict}
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {sub.score}/100
                      </span>
                    </div>
                  </div>

                  <div className="my-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${Math.max(4, sub.score)}%` }}
                    />
                  </div>

                  <p className="text-xs leading-relaxed text-slate-700">{sub.evidence}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Plain-English Webcam & Video Call Presence Summary */}
        {sc.cameraSummary && (
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">
                Webcam &amp; Video Call Presence
              </h2>
              <span
                className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${
                  sc.cameraSummary.lightingLabel === 'Camera Off'
                    ? 'border-slate-300 bg-slate-100 text-slate-700'
                    : sc.cameraSummary.visiblePercent >= 88
                      ? 'border-green-200 bg-green-50 text-green-800'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                {sc.cameraSummary.verdictLabel}
              </span>
            </div>

            <p className="mt-2 max-w-[72ch] text-sm leading-relaxed text-slate-700">
              {sc.cameraSummary.summaryNote}
            </p>

            <div className="mt-4 flex flex-wrap gap-2.5 text-xs font-medium text-slate-700">
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 tabular-nums">
                Visible on Camera: <strong>{sc.cameraSummary.visiblePercent}%</strong>
              </span>
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 tabular-nums">
                Centered in View: <strong>{sc.cameraSummary.centeredPercent}%</strong>
              </span>
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
                Room Lighting: <strong>{sc.cameraSummary.lightingLabel}</strong>
              </span>
            </div>
          </section>
        )}

        {/* Top 3 Actionable Improvements */}
        <section>
          <h2 className="mb-3 text-base font-semibold text-slate-900">
            Top 3 Specific Improvements from Your Attempt
          </h2>
          <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            {sc.improvements.map((imp, idx) => (
              <div key={idx} className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {idx + 1}. {imp.title}
                  </h3>
                  <code className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-xs font-medium text-amber-900">
                    {imp.codeOrMomentRef}
                  </code>
                </div>
                <p className="mt-1.5 max-w-[72ch] text-xs leading-relaxed text-slate-700">
                  {imp.detail}
                </p>
                <div className="mt-2 text-xs font-medium text-blue-800">
                  Recommended next drill: <strong>{imp.practiceFocus}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Reference Approach & Complexity Benchmark */}
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="mb-2.5 text-base font-semibold text-slate-900">
            Reference Approach &amp; Complexity Benchmark
          </h2>
          {session.revealedRubric && (
            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              <span className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 font-mono font-semibold text-blue-900">
                Target Time: {session.revealedRubric.targetTimeComplexity}
              </span>
              <span className="rounded border border-slate-200 bg-slate-100 px-2.5 py-1 font-mono font-semibold text-slate-800">
                Target Space: {session.revealedRubric.targetSpaceComplexity}
              </span>
            </div>
          )}
          <MarkdownView content={sc.optimalSolutionNotes} />
        </section>

        {/* Expandable Test Logs */}
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <button
            type="button"
            aria-expanded={showDiagnostics}
            onClick={() => setShowDiagnostics((v) => !v)}
            className="flex min-h-12 w-full items-center justify-between px-6 py-3.5 text-left text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
          >
            <span>Inspect Visible &amp; Hidden Test Execution Logs</span>
            {showDiagnostics ? (
              <ChevronUp className="h-4 w-4 text-slate-600" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-600" />
            )}
          </button>

          {showDiagnostics && (
            <div className="grid gap-5 border-t border-slate-200 bg-slate-50/70 p-6 md:grid-cols-2">
              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-700">Visible Test Log</div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-900">
                  {sc.visibleTestOutput || 'No output'}
                </pre>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-700">
                  Hidden Grading Test Log
                </div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-900">
                  {sc.hiddenTestOutput || 'No output'}
                </pre>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
