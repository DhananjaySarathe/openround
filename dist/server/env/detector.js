import { getDataRoot } from '../store.js';
import { stripAnsi } from '../utils/jsonRepair.js';
import { detectOS, resolveBinary, runProcess } from '../utils/proc.js';
const PREFERRED_OPENCODE_FREE = [
    'opencode/deepseek-v4.1-flash-free',
    'opencode/glm-5.3-flash-free',
    'opencode/minimax-m3.1-flash-free',
    'opencode/mimo-v2.6-flash-free',
    'opencode/nemotron-3.5-lightning-free',
    'opencode/big-pickle',
    'opencode/beam-free',
    'opencode/flint-40b-free',
];
async function detectClaudeCli() {
    const binaryPath = resolveBinary('claude');
    if (!binaryPath) {
        return {
            id: 'claude',
            name: 'Claude Code CLI (Subscription)',
            tagline: 'Uses your Claude Pro, Max, or Team subscription login (zero API credits)',
            installed: false,
            ready: false,
            models: [],
            statusNote: 'Not installed. Install Claude Code to practice with your Claude subscription.',
        };
    }
    const [verRes, authRes] = await Promise.all([
        runProcess('claude', ['--version'], { timeoutMs: 5000, stripPaidApiKeys: true }),
        runProcess('claude', ['auth', 'status'], { timeoutMs: 5000, stripPaidApiKeys: true }),
    ]);
    const version = stripAnsi(verRes.stdout || verRes.stderr).trim().split('\n')[0] || 'installed';
    let loggedIn = verRes.exitCode === 0;
    let subLabel = 'Claude subscription';
    try {
        const authJson = JSON.parse(stripAnsi(authRes.stdout).trim());
        if (typeof authJson.loggedIn === 'boolean') {
            loggedIn = authJson.loggedIn;
        }
        if (authJson.subscriptionType) {
            subLabel = `Claude ${authJson.subscriptionType} subscription (${authJson.authMethod || 'OAuth'})`;
        }
    }
    catch {
        // older CLI version without JSON auth status
    }
    const models = ['sonnet', 'opus', 'haiku'];
    return {
        id: 'claude',
        name: 'Claude Code CLI (Subscription)',
        tagline: 'Uses your Claude Pro, Max, or Team subscription login (zero API credits)',
        installed: true,
        ready: loggedIn,
        version,
        binaryPath,
        models,
        recommendedModel: 'sonnet',
        statusNote: loggedIn
            ? `Signed in via ${subLabel} • Zero extra API charges`
            : 'Installed, but not signed in yet. Run `claude auth login` in your terminal.',
    };
}
async function detectCodexCli() {
    const binaryPath = resolveBinary('codex');
    if (!binaryPath) {
        return {
            id: 'codex',
            name: 'OpenAI Codex CLI (ChatGPT Subscription)',
            tagline: 'Uses your ChatGPT Plus, Pro, or Team login (zero OpenAI API credits)',
            installed: false,
            ready: false,
            models: [],
            statusNote: 'Not installed. Install @openai/codex to use your ChatGPT subscription.',
        };
    }
    const verRes = await runProcess('codex', ['--version'], {
        timeoutMs: 5000,
        stripPaidApiKeys: true,
    });
    const version = stripAnsi(verRes.stdout || verRes.stderr).trim().split('\n')[0] || 'installed';
    const models = ['default', 'gpt-5-codex', 'o4-mini'];
    return {
        id: 'codex',
        name: 'OpenAI Codex CLI (ChatGPT Subscription)',
        tagline: 'Uses your ChatGPT Plus, Pro, or Team login (zero OpenAI API credits)',
        installed: true,
        ready: verRes.exitCode === 0,
        version,
        binaryPath,
        models,
        recommendedModel: 'default',
        statusNote: `Codex CLI (${version}) • Uses ChatGPT subscription OAuth`,
    };
}
async function detectGeminiCli() {
    const binaryPath = resolveBinary('gemini');
    if (!binaryPath) {
        return {
            id: 'gemini',
            name: 'Google Gemini CLI (Google Login / Subscription)',
            tagline: 'Uses your Google / Gemini subscription or free Google login (zero API keys)',
            installed: false,
            ready: false,
            models: [],
            statusNote: 'Not installed. Install @google/gemini-cli to sign in with your Google account.',
        };
    }
    const verRes = await runProcess('gemini', ['--version'], {
        timeoutMs: 5000,
        stripPaidApiKeys: true,
    });
    const version = stripAnsi(verRes.stdout || verRes.stderr).trim().split('\n')[0] || 'installed';
    const models = ['default', 'gemini-2.5-flash', 'gemini-2.5-pro'];
    return {
        id: 'gemini',
        name: 'Google Gemini CLI (Google Login / Subscription)',
        tagline: 'Uses your Google / Gemini subscription or free Google login (zero API keys)',
        installed: true,
        ready: verRes.exitCode === 0,
        version,
        binaryPath,
        models,
        recommendedModel: 'default',
        statusNote: `Gemini CLI v${version} • Google OAuth login (zero API credits)`,
    };
}
async function detectOpenCode() {
    const binaryPath = resolveBinary('opencode');
    if (!binaryPath) {
        return {
            id: 'opencode',
            name: 'OpenCode CLI (Built-in $0 Free Models)',
            tagline: 'Zero-signup built-in free coding models & subscription OAuth',
            installed: false,
            ready: false,
            models: [],
            statusNote: 'Not installed. Install OpenCode for instant $0 built-in free models.',
        };
    }
    const verRes = await runProcess('opencode', ['--version'], {
        timeoutMs: 5000,
        stripPaidApiKeys: true,
    });
    const version = stripAnsi(verRes.stdout || verRes.stderr).trim().split('\n')[0] || 'installed';
    let models = [];
    const modRes = await runProcess('opencode', ['models'], {
        timeoutMs: 8000,
        stripPaidApiKeys: true,
    });
    if (modRes.exitCode === 0 && modRes.stdout.trim()) {
        const all = stripAnsi(modRes.stdout)
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.includes('/') && !l.startsWith('---') && !l.includes(' '));
        // Strictly keep $0 free models so paid API keys are never billed
        const freeModels = all.filter((m) => m.endsWith('-free') || m === 'opencode/big-pickle');
        const prioritized = [
            ...PREFERRED_OPENCODE_FREE.filter((p) => freeModels.includes(p)),
            ...freeModels.filter((m) => !PREFERRED_OPENCODE_FREE.includes(m)),
        ];
        models = Array.from(new Set(prioritized));
    }
    if (models.length === 0) {
        models = [...PREFERRED_OPENCODE_FREE.slice(0, 4)];
    }
    return {
        id: 'opencode',
        name: 'OpenCode CLI (Built-in $0 Free Models)',
        tagline: 'Zero-signup built-in free coding models & subscription OAuth',
        installed: true,
        ready: verRes.exitCode === 0,
        version,
        binaryPath,
        models,
        recommendedModel: models[0],
        statusNote: `Ready • ${models.length} built-in $0 free models available`,
    };
}
async function detectOllama() {
    const binaryPath = resolveBinary('ollama');
    let version;
    if (binaryPath) {
        const verRes = await runProcess('ollama', ['--version'], { timeoutMs: 4000 });
        const clean = stripAnsi(verRes.stdout || verRes.stderr).trim();
        const match = clean.match(/(\d+\.\d+\.\d+)/);
        version = match?.[1] || 'installed';
    }
    let daemonUp = false;
    let models = [];
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        const resp = await fetch('http://127.0.0.1:11434/api/tags', { signal: ctrl.signal });
        clearTimeout(t);
        if (resp.ok) {
            daemonUp = true;
            const json = (await resp.json());
            models = (json.models || []).map((m) => m.name);
        }
    }
    catch {
        daemonUp = false;
    }
    const installed = Boolean(binaryPath) || daemonUp;
    const ready = daemonUp && models.length > 0;
    let statusNote = 'Not installed. Install Ollama for 100% offline local models.';
    if (installed && !daemonUp) {
        statusNote = 'Installed, but Ollama server is not running (`ollama serve`).';
    }
    else if (daemonUp && models.length === 0) {
        statusNote =
            'Ollama is running, but no models are pulled yet (`ollama pull qwen2.5-coder:7b`).';
    }
    else if (ready) {
        statusNote = `Online locally (${models.length} offline model${models.length === 1 ? '' : 's'} available)`;
    }
    return {
        id: 'ollama',
        name: 'Ollama (100% Offline Local)',
        tagline: 'Runs open-weight models locally on your laptop with zero internet',
        installed,
        ready,
        version,
        binaryPath,
        models,
        recommendedModel: models[0],
        statusNote,
    };
}
const RUNTIME_PROBES = [
    {
        id: 'python',
        label: 'Python',
        extensions: ['.py'],
        candidates: [
            { cmd: 'python3', args: ['--version'] },
            { cmd: 'python', args: ['--version'] },
            { cmd: 'py', args: ['-3', '--version'] },
        ],
    },
    {
        id: 'javascript',
        label: 'JavaScript (Node.js)',
        extensions: ['.js', '.mjs'],
        candidates: [{ cmd: 'node', args: ['--version'] }],
    },
    {
        id: 'typescript',
        label: 'TypeScript',
        extensions: ['.ts'],
        candidates: [
            { cmd: 'tsx', args: ['--version'] },
            { cmd: 'node', args: ['--version'] },
        ],
    },
    {
        id: 'cpp',
        label: 'C++',
        extensions: ['.cpp', '.hpp', '.cc'],
        candidates: [
            { cmd: 'g++', args: ['--version'] },
            { cmd: 'clang++', args: ['--version'] },
        ],
    },
    {
        id: 'java',
        label: 'Java',
        extensions: ['.java'],
        candidates: [{ cmd: 'javac', args: ['-version'] }],
    },
    {
        id: 'go',
        label: 'Go',
        extensions: ['.go'],
        candidates: [{ cmd: 'go', args: ['version'] }],
    },
    {
        id: 'rust',
        label: 'Rust',
        extensions: ['.rs'],
        candidates: [{ cmd: 'rustc', args: ['--version'] }],
    },
    {
        id: 'sql',
        label: 'SQL (SQLite)',
        extensions: ['.sql'],
        candidates: [
            { cmd: 'sqlite3', args: ['--version'] },
            {
                cmd: 'python3',
                args: ['-c', 'import sqlite3; print("Python SQLite", sqlite3.sqlite_version)'],
            },
            {
                cmd: 'python',
                args: ['-c', 'import sqlite3; print("Python SQLite", sqlite3.sqlite_version)'],
            },
        ],
    },
    {
        id: 'csharp',
        label: 'C# (.NET)',
        extensions: ['.cs'],
        candidates: [{ cmd: 'dotnet', args: ['--version'] }],
    },
    {
        id: 'ruby',
        label: 'Ruby',
        extensions: ['.rb'],
        candidates: [{ cmd: 'ruby', args: ['--version'] }],
    },
    {
        id: 'php',
        label: 'PHP',
        extensions: ['.php'],
        candidates: [{ cmd: 'php', args: ['--version'] }],
    },
];
function isStubFailureOutput(combined) {
    const lower = combined.toLowerCase();
    return (lower.includes('unable to locate a java runtime') ||
        lower.includes('no java runtime present') ||
        lower.includes('microsoft store') ||
        lower.includes('xcode-select --install'));
}
async function probeSingleRuntime(spec) {
    for (const cand of spec.candidates) {
        if (spec.id === 'typescript' && cand.cmd === 'node') {
            const majorMinor = process.versions.node.split('.').map(Number);
            const supportsStrip = majorMinor[0] > 22 || (majorMinor[0] === 22 && majorMinor[1] >= 6);
            if (!supportsStrip)
                continue;
            return {
                id: spec.id,
                label: spec.label,
                extensions: spec.extensions,
                installed: true,
                version: `Node v${process.versions.node} (native TS)`,
                command: 'node --experimental-strip-types',
                executionMode: 'local',
            };
        }
        const bin = resolveBinary(cand.cmd);
        if (!bin)
            continue;
        const res = await runProcess(cand.cmd, cand.args, { timeoutMs: 3500 });
        const combined = stripAnsi(`${res.stdout}\n${res.stderr}`).trim();
        if (res.exitCode === 0 && combined && !isStubFailureOutput(combined)) {
            const firstLine = combined.split(/\r?\n/)[0].slice(0, 64);
            return {
                id: spec.id,
                label: spec.label,
                extensions: spec.extensions,
                installed: true,
                version: firstLine,
                command: cand.cmd,
                executionMode: 'local',
            };
        }
    }
    return {
        id: spec.id,
        label: spec.label,
        extensions: spec.extensions,
        installed: false,
        executionMode: 'ai-fallback',
    };
}
let cachedReport = null;
let cacheTimestamp = 0;
export async function detectEnvironment(forceRefresh = false) {
    if (!forceRefresh && cachedReport && Date.now() - cacheTimestamp < 15_000) {
        return cachedReport;
    }
    const [engines, runtimes] = await Promise.all([
        Promise.all([
            detectClaudeCli(),
            detectCodexCli(),
            detectGeminiCli(),
            detectOpenCode(),
            detectOllama(),
        ]),
        Promise.all(RUNTIME_PROBES.map(probeSingleRuntime)),
    ]);
    const readyEngine = engines.find((e) => e.ready);
    const defaultEngine = readyEngine?.id;
    const defaultModel = readyEngine?.recommendedModel;
    cachedReport = {
        os: detectOS(),
        arch: process.arch,
        nodeVersion: process.version,
        dataDir: getDataRoot(),
        engines,
        runtimes,
        hasReadyEngine: Boolean(readyEngine),
        defaultEngine,
        defaultModel,
        checkedAt: new Date().toISOString(),
    };
    cacheTimestamp = Date.now();
    return cachedReport;
}
export function normalizeLanguageId(language) {
    const clean = language.trim().toLowerCase();
    if (clean === 'py' || clean.startsWith('python'))
        return 'python';
    if (clean === 'js' || clean.includes('javascript') || clean === 'node')
        return 'javascript';
    if (clean === 'ts' || clean.includes('typescript'))
        return 'typescript';
    if (clean === 'c++' || clean === 'cpp' || clean === 'cxx')
        return 'cpp';
    if (clean === 'java')
        return 'java';
    if (clean === 'go' || clean === 'golang')
        return 'go';
    if (clean === 'rust' || clean === 'rs')
        return 'rust';
    if (clean.includes('sql') || clean.includes('postgres') || clean.includes('mysql'))
        return 'sql';
    if (clean === 'c#' || clean === 'csharp' || clean === '.net')
        return 'csharp';
    if (clean === 'rb' || clean === 'ruby')
        return 'ruby';
    if (clean === 'php')
        return 'php';
    return clean;
}
//# sourceMappingURL=detector.js.map