import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
export function detectOS() {
    if (process.platform === 'win32')
        return 'windows';
    if (process.platform === 'darwin')
        return 'macos';
    return 'linux';
}
export function buildEnrichedEnv(extraEnv, stripPaidApiKeys = false) {
    const home = homedir();
    const isWin = process.platform === 'win32';
    const currentPath = process.env.PATH || process.env.Path || '';
    const extraPaths = isWin
        ? [
            join(home, '.opencode', 'bin'),
            join(home, '.local', 'bin'),
            join(home, 'AppData', 'Roaming', 'npm'),
            join(home, 'AppData', 'Local', 'Programs', 'Ollama'),
            join(home, 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links'),
            join(home, 'scoop', 'shims'),
            join(home, '.cargo', 'bin'),
            join(home, 'go', 'bin'),
        ]
        : [
            join(home, '.opencode', 'bin'),
            join(home, '.local', 'bin'),
            '/opt/homebrew/bin',
            '/usr/local/bin',
            join(home, '.cargo', 'bin'),
            join(home, 'go', 'bin'),
            join(home, '.nvm', 'current', 'bin'),
        ];
    const existingParts = new Set(currentPath.split(delimiter).filter(Boolean));
    const merged = [
        ...extraPaths.filter((p) => existsSync(p) && !existingParts.has(p)),
        currentPath,
    ]
        .filter(Boolean)
        .join(delimiter);
    const baseEnv = {
        ...process.env,
        PATH: merged,
        ...(isWin ? { Path: merged } : {}),
        NO_COLOR: '1',
        TERM: 'dumb',
        ...extraEnv,
    };
    // Guarantee zero pay-as-you-go API credit billing: force subscription OAuth / $0 free tiers only
    if (stripPaidApiKeys) {
        delete baseEnv.ANTHROPIC_API_KEY;
        delete baseEnv.OPENAI_API_KEY;
        delete baseEnv.GEMINI_API_KEY;
        delete baseEnv.GOOGLE_API_KEY;
        delete baseEnv.OPENROUTER_API_KEY;
    }
    return baseEnv;
}
export function resolveBinary(binName, env = buildEnrichedEnv()) {
    const isWin = process.platform === 'win32';
    const pathStr = env.PATH || env.Path || '';
    const dirs = pathStr.split(delimiter).filter(Boolean);
    const exts = isWin
        ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
            .split(';')
            .filter(Boolean)
            .map((e) => e.toLowerCase())
        : [''];
    for (const dir of dirs) {
        if (isWin) {
            const direct = join(dir, binName);
            if (existsSync(direct) && /\.(exe|cmd|bat|com)$/i.test(binName)) {
                return direct;
            }
            for (const ext of exts) {
                const candidate = join(dir, `${binName}${ext}`);
                if (existsSync(candidate))
                    return candidate;
            }
        }
        else {
            const candidate = join(dir, binName);
            if (existsSync(candidate))
                return candidate;
        }
    }
    return undefined;
}
function killProcessTree(pid) {
    if (!pid)
        return;
    if (process.platform === 'win32') {
        try {
            const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
                stdio: 'ignore',
                windowsHide: true,
            });
            killer.unref();
        }
        catch {
            try {
                process.kill(pid, 'SIGKILL');
            }
            catch {
                // already exited
            }
        }
    }
    else {
        try {
            process.kill(-pid, 'SIGKILL');
        }
        catch {
            try {
                process.kill(pid, 'SIGKILL');
            }
            catch {
                // already exited
            }
        }
    }
}
function quoteWinArg(arg) {
    if (!/[\s"&|<>^()]/.test(arg))
        return arg;
    return `"${arg.replace(/"/g, '\\"')}"`;
}
export function runProcess(command, args, options = {}) {
    const start = Date.now();
    const env = buildEnrichedEnv(options.env, options.stripPaidApiKeys);
    const resolved = resolveBinary(command, env) || command;
    const isWin = process.platform === 'win32';
    const isBatchShim = isWin && /\.(cmd|bat)$/i.test(resolved);
    const timeoutMs = options.timeoutMs ?? 60_000;
    const maxBytes = options.maxOutputBytes ?? 512 * 1024;
    return new Promise((resolve) => {
        let settled = false;
        let timedOut = false;
        let stdout = '';
        let stderr = '';
        let totalBytes = 0;
        const child = isBatchShim
            ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${quoteWinArg(resolved)} ${args.map(quoteWinArg).join(' ')}"`], {
                cwd: options.cwd,
                env,
                windowsVerbatimArguments: true,
                windowsHide: true,
                stdio: ['pipe', 'pipe', 'pipe'],
            })
            : spawn(resolved, args, {
                cwd: options.cwd,
                env,
                detached: !isWin,
                windowsHide: true,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
        const timer = setTimeout(() => {
            timedOut = true;
            killProcessTree(child.pid);
        }, timeoutMs);
        const onAbort = () => {
            killProcessTree(child.pid);
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
        const finish = (exitCode) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', onAbort);
            resolve({
                exitCode,
                stdout,
                stderr,
                timedOut,
                durationMs: Date.now() - start,
            });
        };
        child.stdout?.on('data', (buf) => {
            const text = buf.toString('utf8');
            if (totalBytes < maxBytes) {
                const remaining = maxBytes - totalBytes;
                const slice = text.slice(0, remaining);
                stdout += slice;
                totalBytes += Buffer.byteLength(slice);
            }
            options.onStdoutChunk?.(text);
        });
        child.stderr?.on('data', (buf) => {
            const text = buf.toString('utf8');
            if (totalBytes < maxBytes) {
                const remaining = maxBytes - totalBytes;
                const slice = text.slice(0, remaining);
                stderr += slice;
                totalBytes += Buffer.byteLength(slice);
            }
            options.onStderrChunk?.(text);
        });
        child.on('error', (err) => {
            stderr += `\n${err.message}`;
            finish(127);
        });
        child.on('close', (code) => {
            finish(code ?? (timedOut ? 124 : 1));
        });
        if (child.stdin) {
            child.stdin.on('error', () => {
                // ignore EPIPE if child exits early
            });
            if (options.stdin !== undefined) {
                child.stdin.write(options.stdin, 'utf8');
            }
            child.stdin.end();
        }
    });
}
export function openBrowser(url) {
    try {
        if (process.platform === 'win32') {
            const child = spawn('cmd', ['/c', 'start', '""', url], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
            });
            child.unref();
        }
        else if (process.platform === 'darwin') {
            const child = spawn('open', [url], {
                detached: true,
                stdio: 'ignore',
            });
            child.unref();
        }
        else {
            const child = spawn('xdg-open', [url], {
                detached: true,
                stdio: 'ignore',
            });
            child.unref();
        }
    }
    catch {
        // Non-fatal on headless environments
    }
}
//# sourceMappingURL=proc.js.map