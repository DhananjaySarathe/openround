import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectEnvironment } from '../env/detector.js';
import { extractJsonObject, stripAnsi } from '../utils/jsonRepair.js';
import { runProcess } from '../utils/proc.js';
const NO_TOOL_GUARD = 'IMPORTANT SYSTEM RULE: Respond directly with plain text or markdown/JSON as requested below. ' +
    'Do NOT invoke bash, shell, file-read, file-edit, web, or any external agent tools.\n\n';
const FALLBACK_OPENCODE_MODELS = [
    'opencode/deepseek-v4.1-flash-free',
    'opencode/glm-5.3-flash-free',
    'opencode/minimax-m3.1-flash-free',
    'opencode/mimo-v2.6-flash-free',
    'opencode/big-pickle',
];
async function runClaudeAdapter(opts) {
    const emptyDir = await mkdtemp(join(tmpdir(), 'openround-claude-'));
    const timeoutMs = opts.timeoutMs ?? 120_000;
    const model = (opts.model && opts.model !== 'default' ? opts.model : 'sonnet').replace(/^claude-/, '');
    try {
        const args = [
            '-p',
            '--safe-mode',
            '--tools',
            '',
            '--no-session-persistence',
            '--output-format',
            'stream-json',
            '--verbose',
            '--include-partial-messages',
            '--model',
            model,
        ];
        let lineBuffer = '';
        let streamedText = '';
        let finalResultText = '';
        let errorMsg;
        const handleClaudeLine = (line) => {
            const trimmed = line.trim();
            if (!trimmed.startsWith('{'))
                return;
            try {
                const evt = JSON.parse(trimmed);
                if (evt.type === 'stream_event' &&
                    evt.event?.type === 'content_block_delta' &&
                    evt.event.delta?.type === 'text_delta' &&
                    typeof evt.event.delta.text === 'string') {
                    streamedText += evt.event.delta.text;
                    opts.onToken?.(evt.event.delta.text);
                }
                else if (evt.type === 'result') {
                    if (evt.is_error) {
                        errorMsg = evt.result || evt.error || 'Claude CLI reported an error.';
                    }
                    else if (typeof evt.result === 'string') {
                        finalResultText = evt.result;
                    }
                }
            }
            catch {
                // ignore non-json line
            }
        };
        const res = await runProcess('claude', args, {
            cwd: emptyDir,
            stdin: NO_TOOL_GUARD + opts.prompt,
            timeoutMs,
            stripPaidApiKeys: true,
            signal: opts.signal,
            onStdoutChunk: (chunk) => {
                lineBuffer += chunk;
                const lines = lineBuffer.split(/\r?\n/);
                lineBuffer = lines.pop() ?? '';
                for (const l of lines)
                    handleClaudeLine(l);
            },
        });
        if (lineBuffer.trim())
            handleClaudeLine(lineBuffer);
        const text = (streamedText || finalResultText).trim();
        if (text) {
            if (!streamedText && finalResultText) {
                opts.onToken?.(finalResultText);
            }
            return {
                text,
                engineUsed: 'claude',
                modelUsed: model,
                durationMs: res.durationMs,
            };
        }
        throw new Error(errorMsg ||
            stripAnsi(res.stderr).trim() ||
            'Claude subscription CLI returned no output. Run `claude auth login` in your terminal to verify your subscription session.');
    }
    finally {
        await rm(emptyDir, { recursive: true, force: true }).catch(() => { });
    }
}
async function runCodexAdapter(opts) {
    const emptyDir = await mkdtemp(join(tmpdir(), 'openround-codex-'));
    const timeoutMs = opts.timeoutMs ?? 120_000;
    const model = opts.model && opts.model !== 'default' && opts.model !== 'chatgpt-codex'
        ? opts.model
        : undefined;
    try {
        const args = ['exec', '--skip-git-repo-check', '--ephemeral'];
        if (model) {
            args.push('-m', model);
        }
        args.push('-');
        const res = await runProcess('codex', args, {
            cwd: emptyDir,
            stdin: NO_TOOL_GUARD + opts.prompt,
            timeoutMs,
            stripPaidApiKeys: true,
            signal: opts.signal,
            onStdoutChunk: (chunk) => opts.onToken?.(stripAnsi(chunk)),
        });
        const clean = stripAnsi(res.stdout).trim();
        if (res.exitCode === 0 && clean) {
            return {
                text: clean,
                engineUsed: 'codex',
                modelUsed: model || 'default',
                durationMs: res.durationMs,
            };
        }
        throw new Error(stripAnsi(res.stderr || res.stdout).trim() ||
            'OpenAI Codex CLI failed. Run `codex login` in your terminal to sign in with your ChatGPT subscription.');
    }
    finally {
        await rm(emptyDir, { recursive: true, force: true }).catch(() => { });
    }
}
async function invokeOpenCodeOnce(model, prompt, timeoutMs, onToken, signal) {
    const emptyDir = await mkdtemp(join(tmpdir(), 'openround-oc-'));
    try {
        const args = ['run', '--pure', '--agent', 'plan', '--dir', emptyDir, '--format', 'json'];
        if (model && model !== 'default') {
            args.push('-m', model);
        }
        let lineBuffer = '';
        let collectedText = '';
        let errorDetail;
        const handleLine = (line) => {
            const trimmed = line.trim();
            if (!trimmed.startsWith('{'))
                return;
            try {
                const evt = JSON.parse(trimmed);
                if (evt.type === 'text' && typeof evt.part?.text === 'string') {
                    collectedText += evt.part.text;
                    onToken?.(evt.part.text);
                }
                else if (evt.type === 'error' || evt.error) {
                    if (typeof evt.error === 'string') {
                        errorDetail = evt.error;
                    }
                    else if (evt.error) {
                        errorDetail =
                            evt.error.data?.message || evt.error.message || JSON.stringify(evt.error);
                    }
                }
            }
            catch {
                // non-JSON log line
            }
        };
        const res = await runProcess('opencode', args, {
            cwd: emptyDir,
            stdin: NO_TOOL_GUARD + prompt,
            timeoutMs,
            stripPaidApiKeys: true,
            signal,
            onStdoutChunk: (chunk) => {
                lineBuffer += chunk;
                const lines = lineBuffer.split(/\r?\n/);
                lineBuffer = lines.pop() ?? '';
                for (const l of lines)
                    handleLine(l);
            },
        });
        if (lineBuffer.trim())
            handleLine(lineBuffer);
        if (!collectedText.trim() && res.exitCode !== 0) {
            const cleanStderr = stripAnsi(res.stderr)
                .split(/\r?\n/)
                .filter((l) => l.trim() && !l.trim().startsWith('{'))
                .join(' ')
                .trim();
            errorDetail =
                errorDetail ||
                    (res.timedOut
                        ? 'Model request timed out waiting for free provider capacity.'
                        : cleanStderr || `Model returned no text (exit code ${res.exitCode}).`);
        }
        return { text: collectedText.trim(), errorDetail, durationMs: res.durationMs };
    }
    finally {
        await rm(emptyDir, { recursive: true, force: true }).catch(() => { });
    }
}
async function runOpenCodeAdapter(opts) {
    const timeoutMs = opts.timeoutMs ?? 90_000;
    const primaryModel = opts.model || 'opencode/deepseek-v4.1-flash-free';
    const first = await invokeOpenCodeOnce(primaryModel, opts.prompt, timeoutMs, opts.onToken, opts.signal);
    if (first.text) {
        return {
            text: first.text,
            engineUsed: 'opencode',
            modelUsed: primaryModel,
            durationMs: first.durationMs,
        };
    }
    const alternates = FALLBACK_OPENCODE_MODELS.filter((m) => m !== primaryModel);
    for (const altModel of alternates.slice(0, 3)) {
        if (opts.signal?.aborted)
            break;
        const retry = await invokeOpenCodeOnce(altModel, opts.prompt, timeoutMs, opts.onToken, opts.signal);
        if (retry.text) {
            return {
                text: retry.text,
                engineUsed: 'opencode',
                modelUsed: altModel,
                durationMs: first.durationMs + retry.durationMs,
                retriedWithFallbackModel: true,
            };
        }
    }
    throw new Error(`OpenCode CLI failed (${primaryModel}): ${first.errorDetail || 'No output received. Try re-checking connection or picking another free model.'}`);
}
async function runGeminiAdapter(opts) {
    const emptyDir = await mkdtemp(join(tmpdir(), 'openround-gem-'));
    const timeoutMs = opts.timeoutMs ?? 90_000;
    const model = opts.model && opts.model !== 'default' && opts.model !== 'chatgpt-codex'
        ? opts.model
        : undefined;
    try {
        const args = [
            '-p',
            'Follow the instructions provided via standard input. Reply directly without calling tools.',
            '--output-format',
            'stream-json',
        ];
        if (model) {
            args.push('-m', model);
        }
        let lineBuffer = '';
        let collectedText = '';
        let rawStdout = '';
        const parseGemLine = (line) => {
            const trimmed = line.trim();
            if (!trimmed.startsWith('{'))
                return;
            try {
                const evt = JSON.parse(trimmed);
                if (evt.type === 'message' &&
                    evt.role === 'assistant' &&
                    typeof evt.content === 'string') {
                    collectedText += evt.content;
                    opts.onToken?.(evt.content);
                }
                else if (typeof evt.response === 'string' && !collectedText) {
                    collectedText = evt.response;
                    opts.onToken?.(evt.response);
                }
                else if (evt.type === 'content' && typeof evt.text === 'string') {
                    collectedText += evt.text;
                    opts.onToken?.(evt.text);
                }
            }
            catch {
                // ignore non-json
            }
        };
        const res = await runProcess('gemini', args, {
            cwd: emptyDir,
            stdin: NO_TOOL_GUARD + opts.prompt,
            timeoutMs,
            stripPaidApiKeys: true,
            signal: opts.signal,
            onStdoutChunk: (chunk) => {
                rawStdout += chunk;
                lineBuffer += chunk;
                const lines = lineBuffer.split(/\r?\n/);
                lineBuffer = lines.pop() ?? '';
                for (const l of lines)
                    parseGemLine(l);
            },
        });
        if (lineBuffer.trim())
            parseGemLine(lineBuffer);
        if (collectedText.trim()) {
            return {
                text: collectedText.trim(),
                engineUsed: 'gemini',
                modelUsed: model || 'default',
                durationMs: res.durationMs,
            };
        }
        const plainArgs = ['-p', 'Follow the instructions provided via standard input.'];
        if (model)
            plainArgs.push('-m', model);
        const plainRes = await runProcess('gemini', plainArgs, {
            cwd: emptyDir,
            stdin: NO_TOOL_GUARD + opts.prompt,
            timeoutMs,
            stripPaidApiKeys: true,
            signal: opts.signal,
            onStdoutChunk: (chunk) => opts.onToken?.(stripAnsi(chunk)),
        });
        const plainClean = stripAnsi(plainRes.stdout).trim();
        if (plainClean) {
            return {
                text: plainClean,
                engineUsed: 'gemini',
                modelUsed: model || 'default',
                durationMs: res.durationMs + plainRes.durationMs,
            };
        }
        throw new Error(stripAnsi(plainRes.stderr || res.stderr || rawStdout).trim() ||
            'Gemini CLI returned an empty response. Run `gemini` once in your terminal to sign in with your Google subscription.');
    }
    finally {
        await rm(emptyDir, { recursive: true, force: true }).catch(() => { });
    }
}
async function runOllamaAdapter(opts) {
    const start = Date.now();
    let model = opts.model;
    if (!model || model === 'default') {
        const env = await detectEnvironment();
        const ollamaEngine = env.engines.find((e) => e.id === 'ollama');
        model = ollamaEngine?.recommendedModel || 'qwen2.5-coder:7b';
    }
    try {
        const resp = await fetch('http://127.0.0.1:11434/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model,
                stream: true,
                messages: [{ role: 'user', content: opts.prompt }],
            }),
            signal: opts.signal,
        });
        if (!resp.ok) {
            const errBody = await resp.text();
            throw new Error(`Ollama HTTP ${resp.status}: ${errBody}`);
        }
        const reader = resp.body?.getReader();
        if (!reader)
            throw new Error('Ollama response stream unavailable.');
        const decoder = new TextDecoder();
        let buf = '';
        let full = '';
        while (true) {
            const { value, done } = await reader.read();
            if (done)
                break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split(/\r?\n/);
            buf = lines.pop() ?? '';
            for (const line of lines) {
                if (!line.trim())
                    continue;
                try {
                    const parsed = JSON.parse(line);
                    if (parsed.error)
                        throw new Error(parsed.error);
                    if (parsed.message?.content) {
                        full += parsed.message.content;
                        opts.onToken?.(parsed.message.content);
                    }
                }
                catch {
                    // continue
                }
            }
        }
        if (full.trim()) {
            return {
                text: full.trim(),
                engineUsed: 'ollama',
                modelUsed: model,
                durationMs: Date.now() - start,
            };
        }
    }
    catch (httpErr) {
        const cliRes = await runProcess('ollama', ['run', model], {
            stdin: opts.prompt,
            timeoutMs: opts.timeoutMs ?? 90_000,
            signal: opts.signal,
            onStdoutChunk: (chunk) => opts.onToken?.(stripAnsi(chunk)),
        });
        const clean = stripAnsi(cliRes.stdout).trim();
        if (cliRes.exitCode === 0 && clean) {
            return {
                text: clean,
                engineUsed: 'ollama',
                modelUsed: model,
                durationMs: cliRes.durationMs,
            };
        }
        const msg = httpErr instanceof Error ? httpErr.message : String(httpErr);
        throw new Error(`Ollama failed for model "${model}": ${msg}. Ensure \`ollama serve\` is running and a model is pulled.`);
    }
    throw new Error(`Ollama returned an empty response for model "${model}".`);
}
export async function generateText(opts) {
    if (opts.engine === 'claude')
        return runClaudeAdapter(opts);
    if (opts.engine === 'codex')
        return runCodexAdapter(opts);
    if (opts.engine === 'gemini')
        return runGeminiAdapter(opts);
    if (opts.engine === 'opencode')
        return runOpenCodeAdapter(opts);
    if (opts.engine === 'ollama')
        return runOllamaAdapter(opts);
    throw new Error(`Unsupported AI engine: ${String(opts.engine)}`);
}
export async function generateStructuredJson(opts, validate) {
    const firstResp = await generateText(opts);
    try {
        const parsed = extractJsonObject(firstResp.text);
        return { data: validate(parsed), meta: firstResp };
    }
    catch (firstErr) {
        const repairPrompt = [
            'Your previous output could not be parsed or failed schema validation.',
            `Validation error: ${firstErr instanceof Error ? firstErr.message : String(firstErr)}`,
            '',
            'Rewrite the content below as ONLY a single strictly valid JSON object (no markdown fences, no commentary, all newlines inside strings escaped as \\n):',
            '',
            firstResp.text.slice(0, 14_000),
        ].join('\n');
        const repairResp = await generateText({
            engine: opts.engine,
            model: opts.model,
            prompt: repairPrompt,
            timeoutMs: 60_000,
            signal: opts.signal,
        });
        const repairedParsed = extractJsonObject(repairResp.text);
        return {
            data: validate(repairedParsed),
            meta: {
                ...repairResp,
                durationMs: firstResp.durationMs + repairResp.durationMs,
            },
        };
    }
}
export async function testEngineConnection(engine, model) {
    const start = Date.now();
    try {
        const resp = await generateText({
            engine,
            model,
            prompt: 'Reply with a short 5-word confirmation that OpenRound interview simulator is connected.',
            timeoutMs: 30_000,
        });
        return {
            ok: true,
            latencyMs: Date.now() - start,
            modelUsed: resp.modelUsed,
            reply: resp.text.slice(0, 160),
        };
    }
    catch (err) {
        return {
            ok: false,
            latencyMs: Date.now() - start,
            modelUsed: model || 'default',
            reply: '',
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
//# sourceMappingURL=adapters.js.map