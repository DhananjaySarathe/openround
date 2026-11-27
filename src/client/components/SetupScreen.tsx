import { useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Loader2,
  RefreshCw,
  Wifi,
  XCircle,
} from 'lucide-react';
import type { EngineId, EnvironmentReport, OSPlatform } from '../../shared/types';
import { api } from '../api';

interface SetupScreenProps {
  env: EnvironmentReport;
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onContinue: () => void;
}

const INSTALL_GUIDES: Record<
  OSPlatform,
  Array<{ title: string; note: string; steps: Array<{ label: string; cmd: string }> }>
> = {
  macos: [
    {
      title: 'Claude / ChatGPT / Gemini Subscription CLIs',
      note: 'Use your existing flat-rate login (zero API credits)',
      steps: [
        { label: 'Claude Pro/Max/Team CLI', cmd: 'npm install -g @anthropic-ai/claude-code && claude auth login' },
        { label: 'ChatGPT Plus/Pro CLI', cmd: 'npm install -g @openai/codex && codex login' },
        { label: 'Google Gemini CLI', cmd: 'npm install -g @google/gemini-cli && gemini' },
      ],
    },
    {
      title: 'OpenCode CLI (Built-in $0 Free Models)',
      note: 'No subscription or API key needed',
      steps: [
        { label: 'Install OpenCode CLI', cmd: 'curl -fsSL https://opencode.ai/install | bash' },
        { label: 'List free models', cmd: 'opencode models opencode' },
      ],
    },
    {
      title: 'Ollama (100% Offline Local)',
      note: 'Runs open-weight models on your laptop',
      steps: [
        { label: 'Install & start server', cmd: 'brew install ollama && ollama serve' },
        { label: 'Pull coding model', cmd: 'ollama pull qwen2.5-coder:7b' },
      ],
    },
  ],
  windows: [
    {
      title: 'Claude / ChatGPT / Gemini Subscription CLIs',
      note: 'Use your existing flat-rate login (zero API credits)',
      steps: [
        { label: 'Claude Pro/Max/Team CLI', cmd: 'npm install -g @anthropic-ai/claude-code && claude auth login' },
        { label: 'ChatGPT Plus/Pro CLI', cmd: 'npm install -g @openai/codex && codex login' },
        { label: 'Google Gemini CLI', cmd: 'npm install -g @google/gemini-cli && gemini' },
      ],
    },
    {
      title: 'OpenCode CLI (Built-in $0 Free Models)',
      note: 'No subscription or API key needed',
      steps: [
        { label: 'Install via npm (PowerShell)', cmd: 'npm install -g opencode-ai' },
        { label: 'List free models', cmd: 'opencode models opencode' },
      ],
    },
    {
      title: 'Ollama for Windows (100% Offline)',
      note: 'Runs open-weight models on your laptop',
      steps: [
        { label: 'Install via Winget', cmd: 'winget install Ollama.Ollama' },
        { label: 'Pull coding model', cmd: 'ollama pull qwen2.5-coder:7b' },
      ],
    },
  ],
  linux: [
    {
      title: 'Claude / ChatGPT / Gemini Subscription CLIs',
      note: 'Use your existing flat-rate login (zero API credits)',
      steps: [
        { label: 'Claude Pro/Max/Team CLI', cmd: 'npm install -g @anthropic-ai/claude-code && claude auth login' },
        { label: 'ChatGPT Plus/Pro CLI', cmd: 'npm install -g @openai/codex && codex login' },
        { label: 'Google Gemini CLI', cmd: 'npm install -g @google/gemini-cli && gemini' },
      ],
    },
    {
      title: 'OpenCode CLI (Built-in $0 Free Models)',
      note: 'No subscription or API key needed',
      steps: [
        { label: 'Install OpenCode CLI', cmd: 'curl -fsSL https://opencode.ai/install | bash' },
        { label: 'List free models', cmd: 'opencode models opencode' },
      ],
    },
    {
      title: 'Ollama (100% Offline)',
      note: 'Runs open-weight models on your laptop',
      steps: [
        { label: 'Install Ollama', cmd: 'curl -fsSL https://ollama.com/install.sh | sh' },
        { label: 'Pull coding model', cmd: 'ollama pull qwen2.5-coder:7b' },
      ],
    },
  ],
};

function CopyCmdRow({ label, cmd }: { label: string; cmd: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-200/80 pt-2.5 first:border-t-0 first:pt-0">
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-600">{label}</div>
        <code className="mt-0.5 block truncate font-mono text-xs text-slate-900">{cmd}</code>
      </div>
      <button
        type="button"
        onClick={() => {
          navigator.clipboard.writeText(cmd);
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        }}
        aria-label={`Copy command: ${cmd}`}
        className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-green-700" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export function SetupScreen({ env, refreshing, onRefresh, onContinue }: SetupScreenProps) {
  const [selectedOsTab, setSelectedOsTab] = useState<OSPlatform>(env.os);
  const [testingEngine, setTestingEngine] = useState<EngineId | null>(null);
  const [pingResults, setPingResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; reply: string; modelUsed: string; error?: string }>
  >({});

  const handlePing = async (engineId: EngineId, model?: string) => {
    setTestingEngine(engineId);
    try {
      const res = await api.testConnection(engineId, model);
      setPingResults((prev) => ({ ...prev, [engineId]: res }));
    } finally {
      setTestingEngine(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f9fc] text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-700 text-white">
              <Code2 className="h-5 w-5" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-slate-900">OpenRound</span>
              <span className="ml-2.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                100% Free • Local-First
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              Re-Check System
            </button>

            {env.hasReadyEngine && (
              <button
                type="button"
                onClick={onContinue}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800"
              >
                Enter Interview Lobby
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-6 py-8">
        {/* Intro Heading (No eyebrow above h1) */}
        <section>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Subscription &amp; Free AI CLI Check
          </h1>
          <p className="mt-2 max-w-[72ch] text-sm leading-relaxed text-slate-600">
            OpenRound runs 100% on your existing AI subscription logins (Claude, ChatGPT/Codex, or
            Gemini CLI) or zero-cost local/free engines (OpenCode &amp; Ollama) on your{' '}
            <strong className="font-semibold text-slate-800">{env.os.toUpperCase()}</strong> laptop.
            Pay-per-token API keys are automatically stripped so you are never charged extra API
            credits.
          </p>
        </section>

        {/* AI CLI Engines Table/List Surface */}
        <section>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Free AI CLI &amp; Local Model Engines
            </h2>
            <span className="text-xs font-medium text-slate-600">
              At least 1 ready engine required to generate interviews
            </span>
          </div>

          <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            {env.engines.map((eng) => {
              const ping = pingResults[eng.id];
              return (
                <div
                  key={eng.id}
                  className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-sm font-semibold text-slate-900">{eng.name}</h3>
                      {eng.ready ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-green-200 bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Ready
                        </span>
                      ) : eng.installed ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          Needs Setup
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                          <XCircle className="h-3.5 w-3.5" />
                          Not Installed
                        </span>
                      )}
                      {eng.recommendedModel && (
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                          {eng.recommendedModel}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600">{eng.statusNote}</p>

                    {ping && (
                      <div
                        className={`mt-2 rounded-lg border px-3 py-2 text-xs ${
                          ping.ok
                            ? 'border-green-200 bg-green-50 text-green-900'
                            : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                      >
                        {ping.ok ? (
                          <span className="tabular-nums">
                            <strong>
                              Connected in {(ping.latencyMs / 1000).toFixed(1)}s ({ping.modelUsed}):
                            </strong>{' '}
                            &ldquo;{ping.reply}&rdquo;
                          </span>
                        ) : (
                          <span>{ping.error}</span>
                        )}
                      </div>
                    )}
                  </div>

                  {eng.installed && (
                    <button
                      type="button"
                      onClick={() => handlePing(eng.id, eng.recommendedModel)}
                      disabled={testingEngine === eng.id}
                      className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition hover:border-blue-600 hover:text-blue-700 disabled:opacity-50"
                    >
                      {testingEngine === eng.id ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Testing Connection...
                        </>
                      ) : (
                        <>
                          <Wifi className="h-3.5 w-3.5" />
                          Test Live Connection
                        </>
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* OS-Specific Setup Guide */}
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {env.hasReadyEngine
                  ? 'Add Another Free AI CLI Engine'
                  : 'Quick Setup: Install Any Free AI CLI'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Copy and run in your terminal, then click Re-Check System above.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Operating system setup commands"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 text-xs"
            >
              {(['macos', 'windows', 'linux'] as OSPlatform[]).map((plat) => (
                <button
                  key={plat}
                  role="tab"
                  aria-selected={selectedOsTab === plat}
                  type="button"
                  onClick={() => setSelectedOsTab(plat)}
                  className={`min-h-8 rounded-md px-3.5 py-1 font-semibold transition ${
                    selectedOsTab === plat
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {plat === 'macos' ? 'macOS' : plat === 'windows' ? 'Windows' : 'Linux'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs lg:grid-cols-3 lg:divide-x lg:divide-y-0">
            {INSTALL_GUIDES[selectedOsTab].map((guide) => (
              <div key={guide.title} className="p-5">
                <h3 className="text-sm font-semibold text-slate-900">{guide.title}</h3>
                <p className="mt-0.5 mb-4 text-xs text-slate-600">{guide.note}</p>
                <div className="space-y-2.5">
                  {guide.steps.map((s) => (
                    <CopyCmdRow key={s.cmd} label={s.label} cmd={s.cmd} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Local Compilers & Runtimes */}
        <section>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Detected Local Compilers &amp; Runtimes
            </h2>
            <span className="text-xs text-slate-600">
              Missing or custom languages automatically use AI-Reviewed Test Execution
            </span>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="grid divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x lg:grid-cols-3">
              {env.runtimes.map((rt) => (
                <div key={rt.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-900">{rt.label}</div>
                    <div className="truncate font-mono text-[11px] text-slate-600">
                      {rt.installed ? rt.version : 'AI-Verified Fallback'}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      rt.installed
                        ? 'border-green-200 bg-green-50 text-green-800'
                        : 'border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {rt.installed ? 'Local' : 'AI Fallback'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
