import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEngineConnection } from './ai/adapters.js';
import { generateInterviewSession, gradeInterviewSession, streamCopilotReply, streamInterviewerReply, } from './ai/orchestrator.js';
import { detectEnvironment } from './env/detector.js';
import { executeTestSuite } from './runner/codeRunner.js';
import { deleteSession, getSessionWorkspaceDir, listSessionSummaries, loadSession, mutateSession, sanitizeRelativePath, saveSession, syncWorkspaceFilesToDisk, toPublicSession, } from './store.js';
import { openBrowser } from './utils/proc.js';
import { getVoiceSystemStatus, synthesizeWithVoiceStudio, transcribeAudioBuffer, warmUpVoiceStudio, } from './voice/voiceService.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST_DIR = normalize(join(__dirname, '..', '..', 'dist', 'client'));
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};
function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
    });
    res.end(body);
}
function initSse(res) {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
    });
    res.flushHeaders?.();
    return (event, data) => {
        if (!res.writableEnded) {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
    };
}
async function readRawBody(req, maxBytes = 15 * 1024 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buf.length;
        if (size > maxBytes) {
            throw new Error('Audio payload too large');
        }
        chunks.push(buf);
    }
    return Buffer.concat(chunks);
}
async function readJsonBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buf.length;
        if (size > 5 * 1024 * 1024) {
            throw new Error('Request payload too large');
        }
        chunks.push(buf);
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw)
        return {};
    return JSON.parse(raw);
}
export function createAppServer() {
    return createServer(async (req, res) => {
        try {
            if (req.method === 'OPTIONS') {
                res.writeHead(204, {
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
                    'Access-Control-Allow-Headers': 'Content-Type',
                });
                res.end();
                return;
            }
            const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = urlObj.pathname;
            // 1. Environment & Setup Endpoints
            if (req.method === 'GET' && pathname === '/api/env') {
                const force = urlObj.searchParams.get('refresh') === '1';
                const report = await detectEnvironment(force);
                sendJson(res, 200, report);
                return;
            }
            if (req.method === 'POST' && pathname === '/api/env/test') {
                const body = await readJsonBody(req);
                if (!body.engine) {
                    sendJson(res, 400, { error: 'Missing engine field' });
                    return;
                }
                const ping = await testEngineConnection(body.engine, body.model);
                sendJson(res, 200, ping);
                return;
            }
            // 1b. Local Neural VoiceStudio TTS + Whisper STT Endpoints
            if (req.method === 'GET' && pathname === '/api/voice/status') {
                const status = await getVoiceSystemStatus();
                sendJson(res, 200, status);
                return;
            }
            if (req.method === 'POST' && pathname === '/api/voice/speak') {
                const body = await readJsonBody(req);
                if (!body.text?.trim()) {
                    sendJson(res, 400, { error: 'Missing text' });
                    return;
                }
                const abortCtrl = new AbortController();
                res.on('close', () => {
                    if (!res.writableEnded)
                        abortCtrl.abort();
                });
                const wavBuf = await synthesizeWithVoiceStudio(body.text, body.presetId, abortCtrl.signal);
                if (!wavBuf) {
                    sendJson(res, 503, { fallback: 'browser' });
                    return;
                }
                res.writeHead(200, {
                    'Content-Type': 'audio/wav',
                    'Content-Length': String(wavBuf.length),
                    'Cache-Control': 'no-store',
                    'Access-Control-Allow-Origin': '*',
                });
                res.end(wavBuf);
                return;
            }
            if (req.method === 'POST' && pathname === '/api/voice/transcribe') {
                const ext = urlObj.searchParams.get('ext') || 'webm';
                const rawAudio = await readRawBody(req);
                const result = await transcribeAudioBuffer(rawAudio, ext);
                sendJson(res, 200, result);
                return;
            }
            // 2. Sessions Collection
            if (req.method === 'GET' && pathname === '/api/sessions') {
                const summaries = await listSessionSummaries();
                sendJson(res, 200, { sessions: summaries });
                return;
            }
            if (req.method === 'POST' && pathname === '/api/sessions') {
                const config = await readJsonBody(req);
                if (!config.language || !config.track || !config.engine) {
                    sendJson(res, 400, { error: 'language, track, and engine are required.' });
                    return;
                }
                const session = await generateInterviewSession(config);
                await saveSession(session);
                await syncWorkspaceFilesToDisk(getSessionWorkspaceDir(session.id), session.files);
                sendJson(res, 201, { session: toPublicSession(session) });
                return;
            }
            // 3. Single Session Routes: /api/sessions/:id[/action]
            const sessionMatch = pathname.match(/^\/api\/sessions\/([a-zA-Z0-9_-]+)(?:\/([a-z-]+))?$/);
            if (sessionMatch) {
                const sessionId = sessionMatch[1];
                const action = sessionMatch[2];
                if (!action && req.method === 'GET') {
                    const session = await loadSession(sessionId);
                    if (!session) {
                        sendJson(res, 404, { error: 'Session not found' });
                        return;
                    }
                    sendJson(res, 200, { session: toPublicSession(session) });
                    return;
                }
                if (!action && req.method === 'DELETE') {
                    await deleteSession(sessionId);
                    sendJson(res, 200, { ok: true });
                    return;
                }
                const session = await loadSession(sessionId);
                if (!session) {
                    sendJson(res, 404, { error: 'Session not found' });
                    return;
                }
                // Save file edits + timer sync (+ optional copilot patch apply event)
                if (action === 'files' && req.method === 'PUT') {
                    const body = await readJsonBody(req);
                    const updated = await mutateSession(sessionId, async (latest) => {
                        if (Array.isArray(body.files)) {
                            latest.files = body.files.map((f) => ({
                                path: sanitizeRelativePath(f.path),
                                content: String(f.content ?? ''),
                                isTest: Boolean(f.isTest),
                                readOnly: Boolean(f.readOnly),
                            }));
                            await syncWorkspaceFilesToDisk(getSessionWorkspaceDir(latest.id), latest.files);
                        }
                        if (typeof body.remainingSeconds === 'number' && Number.isFinite(body.remainingSeconds)) {
                            latest.remainingSeconds = Math.max(0, Math.floor(body.remainingSeconds));
                        }
                        if (body.copilotApply) {
                            const evt = {
                                id: randomUUID(),
                                timestamp: new Date().toISOString(),
                                type: 'apply-code',
                                summary: `Applied Copilot code suggestion into ${body.copilotApply.targetFile}`,
                                targetFile: body.copilotApply.targetFile,
                                snippetPreview: body.copilotApply.snippetPreview.slice(0, 300),
                            };
                            latest.copilotEvents.push(evt);
                        }
                    });
                    sendJson(res, 200, { session: toPublicSession(updated || session) });
                    return;
                }
                // Run Visible Tests
                if (action === 'run-tests' && req.method === 'POST') {
                    const body = await readJsonBody(req);
                    const normalizedFiles = Array.isArray(body.files)
                        ? body.files.map((f) => ({
                            path: sanitizeRelativePath(f.path),
                            content: String(f.content ?? ''),
                            isTest: Boolean(f.isTest),
                            readOnly: Boolean(f.readOnly),
                        }))
                        : session.files;
                    await syncWorkspaceFilesToDisk(getSessionWorkspaceDir(session.id), normalizedFiles);
                    const solutionFiles = normalizedFiles.filter((f) => !f.isTest);
                    const visibleTestFiles = normalizedFiles.filter((f) => f.isTest);
                    const testRecord = await executeTestSuite({
                        language: session.config.language,
                        solutionFiles,
                        testFiles: visibleTestFiles,
                        scope: 'visible',
                        engine: session.config.engine,
                        model: session.config.model,
                        problemSummary: session.summary,
                    });
                    let shouldNudgeInterviewer = false;
                    const updated = await mutateSession(sessionId, (latest) => {
                        if (Array.isArray(body.files)) {
                            latest.files = normalizedFiles;
                        }
                        if (typeof body.remainingSeconds === 'number') {
                            latest.remainingSeconds = Math.max(0, Math.floor(body.remainingSeconds));
                        }
                        const prevPassed = latest.testRuns.some((r) => r.scope === 'visible' && r.passed);
                        latest.testRuns.push(testRecord);
                        const recentFails = latest.testRuns
                            .slice(-2)
                            .filter((r) => r.scope === 'visible' && !r.passed).length;
                        shouldNudgeInterviewer =
                            (!prevPassed && testRecord.passed) ||
                                (recentFails === 2 && latest.testRuns.length <= 4);
                    });
                    sendJson(res, 200, {
                        testRun: testRecord,
                        shouldProactiveCheckIn: shouldNudgeInterviewer,
                        session: toPublicSession(updated || session),
                    });
                    return;
                }
                // Transition from Phase 1 (Coding with IDE AI) -> Phase 2 (Live Spoken Code Defense) via SSE
                if (action === 'start-defense' && req.method === 'POST') {
                    const body = await readJsonBody(req);
                    const lockedSnap = await mutateSession(sessionId, async (latest) => {
                        if (Array.isArray(body.files)) {
                            latest.files = body.files.map((f) => ({
                                path: sanitizeRelativePath(f.path),
                                content: String(f.content ?? ''),
                                isTest: Boolean(f.isTest),
                                readOnly: true,
                            }));
                            await syncWorkspaceFilesToDisk(getSessionWorkspaceDir(latest.id), latest.files);
                        }
                        else {
                            latest.files = latest.files.map((f) => ({ ...f, readOnly: true }));
                        }
                        if (typeof body.remainingSeconds === 'number') {
                            latest.remainingSeconds = Math.max(0, Math.floor(body.remainingSeconds));
                        }
                        latest.phase = 'defense';
                        latest.defenseTurnCount = 1;
                    });
                    const activeSnap = lockedSnap || session;
                    const sendEvent = initSse(res);
                    const abortCtrl = new AbortController();
                    res.on('close', () => {
                        if (!res.writableEnded)
                            abortCtrl.abort();
                    });
                    try {
                        const reply = await streamInterviewerReply(activeSnap, 'defense-start', (delta) => sendEvent('token', { delta }), abortCtrl.signal);
                        const assistantMsg = {
                            id: randomUUID(),
                            channel: 'interviewer',
                            role: 'assistant',
                            content: reply.text,
                            timestamp: new Date().toISOString(),
                            trigger: 'defense-start',
                            modelUsed: reply.modelUsed,
                        };
                        const merged = await mutateSession(sessionId, (latest) => {
                            latest.messages.push(assistantMsg);
                        });
                        sendEvent('done', {
                            message: assistantMsg,
                            session: toPublicSession(merged || activeSnap),
                        });
                    }
                    catch (err) {
                        sendEvent('error', {
                            error: err instanceof Error ? err.message : String(err),
                        });
                    }
                    finally {
                        res.end();
                    }
                    return;
                }
                // Stream Interviewer or Copilot Chat via SSE
                if (action === 'chat' && req.method === 'POST') {
                    const body = await readJsonBody(req);
                    const channel = body.channel === 'copilot' ? 'copilot' : 'interviewer';
                    if (channel === 'copilot' && session.config.mode !== 'ai-assisted') {
                        sendJson(res, 400, { error: 'Copilot is only enabled in AI-Assisted Coding Round mode.' });
                        return;
                    }
                    if (channel === 'copilot' && session.phase === 'defense') {
                        sendJson(res, 400, { error: 'IDE AI Assistant is locked during Live Code Defense.' });
                        return;
                    }
                    const trigger = body.trigger || 'user';
                    const snapshotForPrompt = await mutateSession(sessionId, (latest) => {
                        if (Array.isArray(body.files) && latest.phase !== 'defense') {
                            latest.files = body.files.map((f) => ({
                                path: sanitizeRelativePath(f.path),
                                content: String(f.content ?? ''),
                                isTest: Boolean(f.isTest),
                                readOnly: Boolean(f.readOnly),
                            }));
                        }
                        if (typeof body.remainingSeconds === 'number') {
                            latest.remainingSeconds = Math.max(0, Math.floor(body.remainingSeconds));
                        }
                        if (trigger === 'user' && body.message?.trim()) {
                            const userMsg = {
                                id: randomUUID(),
                                channel,
                                role: 'user',
                                content: body.message.trim(),
                                timestamp: new Date().toISOString(),
                                trigger: 'user',
                            };
                            latest.messages.push(userMsg);
                            if (channel === 'interviewer' && latest.phase === 'defense') {
                                latest.defenseTurnCount = (latest.defenseTurnCount || 1) + 1;
                            }
                            if (channel === 'copilot') {
                                latest.copilotEvents.push({
                                    id: randomUUID(),
                                    timestamp: userMsg.timestamp,
                                    type: 'prompt',
                                    summary: `Asked IDE AI: "${body.message.trim().slice(0, 120)}"`,
                                    targetFile: body.activeFilePath,
                                });
                            }
                        }
                    });
                    const activeSnap = snapshotForPrompt || session;
                    const sendEvent = initSse(res);
                    const abortCtrl = new AbortController();
                    res.on('close', () => {
                        if (!res.writableEnded)
                            abortCtrl.abort();
                    });
                    try {
                        const reply = channel === 'copilot'
                            ? await streamCopilotReply(activeSnap, body.activeFilePath, (delta) => sendEvent('token', { delta }), abortCtrl.signal)
                            : await streamInterviewerReply(activeSnap, trigger, (delta) => sendEvent('token', { delta }), abortCtrl.signal, { presence: body.videoPresence, event: body.videoEvent });
                        const assistantMsg = {
                            id: randomUUID(),
                            channel,
                            role: 'assistant',
                            content: reply.text,
                            timestamp: new Date().toISOString(),
                            trigger,
                            modelUsed: reply.modelUsed,
                        };
                        const mergedAfterStream = await mutateSession(sessionId, (latest) => {
                            latest.messages.push(assistantMsg);
                        });
                        sendEvent('done', {
                            message: assistantMsg,
                            session: toPublicSession(mergedAfterStream || activeSnap),
                        });
                    }
                    catch (err) {
                        sendEvent('error', {
                            error: err instanceof Error ? err.message : String(err),
                        });
                    }
                    finally {
                        res.end();
                    }
                    return;
                }
                // Submit & Grade Session
                if (action === 'submit' && req.method === 'POST') {
                    const body = await readJsonBody(req);
                    if (Array.isArray(body.files)) {
                        session.files = body.files.map((f) => ({
                            path: sanitizeRelativePath(f.path),
                            content: String(f.content ?? ''),
                            isTest: Boolean(f.isTest),
                            readOnly: Boolean(f.readOnly),
                        }));
                        await syncWorkspaceFilesToDisk(getSessionWorkspaceDir(session.id), session.files);
                    }
                    if (typeof body.remainingSeconds === 'number') {
                        session.remainingSeconds = Math.max(0, Math.floor(body.remainingSeconds));
                    }
                    session.status = 'grading';
                    await saveSession(session);
                    const scorecard = await gradeInterviewSession(session);
                    if (body.cameraSummary && typeof body.cameraSummary.visiblePercent === 'number') {
                        scorecard.cameraSummary = body.cameraSummary;
                    }
                    session.scorecard = scorecard;
                    session.status = 'completed';
                    session.completedAt = new Date().toISOString();
                    await saveSession(session);
                    sendJson(res, 200, {
                        scorecard,
                        session: toPublicSession(session),
                    });
                    return;
                }
            }
            if (pathname.startsWith('/api/')) {
                sendJson(res, 404, { error: `Unknown API endpoint: ${pathname}` });
                return;
            }
            // 4. Static Frontend SPA Serving
            if (existsSync(CLIENT_DIST_DIR)) {
                const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
                const candidate = normalize(join(CLIENT_DIST_DIR, rel));
                if (candidate.startsWith(CLIENT_DIST_DIR) && existsSync(candidate)) {
                    const ext = extname(candidate).toLowerCase();
                    const content = await readFile(candidate);
                    res.writeHead(200, {
                        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
                    });
                    res.end(content);
                    return;
                }
                const indexHtml = join(CLIENT_DIST_DIR, 'index.html');
                if (existsSync(indexHtml)) {
                    const content = await readFile(indexHtml);
                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end(content);
                    return;
                }
            }
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('OpenRound API server is running. Build client with `npm run build` or start Vite dev server.');
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!res.headersSent) {
                sendJson(res, 500, { error: msg });
            }
            else if (!res.writableEnded) {
                res.end();
            }
        }
    });
}
export async function startServer(options) {
    const basePort = options?.port ?? Number(process.env.PORT || 4321);
    const autoOpen = options?.autoOpen ??
        (!process.argv.includes('--no-open') && process.env.CI !== '1' && process.env.NODE_ENV !== 'test');
    for (let attempt = 0; attempt < 15; attempt++) {
        const port = basePort + attempt;
        const server = createAppServer();
        try {
            await new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(port, '127.0.0.1', () => resolve());
            });
            const addr = server.address();
            const boundPort = typeof addr === 'object' && addr ? addr.port : port;
            const url = `http://127.0.0.1:${boundPort}`;
            console.log(`\n  \x1b[32m●\x1b[0m \x1b[1mOpenRound\x1b[0m — Free Local AI Coding Interview Simulator`);
            console.log(`  \x1b[36m➜\x1b[0m Studio URL: \x1b[4m${url}\x1b[0m`);
            console.log(`  \x1b[90m100% Local-First • Zero Credits • Zero Telemetry\x1b[0m\n`);
            if (autoOpen) {
                openBrowser(url);
            }
            // Warm up local VoiceStudio neural voice in background if running
            warmUpVoiceStudio().catch(() => { });
            return {
                port: boundPort,
                url,
                close: () => new Promise((resolve) => {
                    server.close(() => resolve());
                }),
            };
        }
        catch (err) {
            const code = err.code;
            if (code === 'EADDRINUSE' && basePort !== 0) {
                continue;
            }
            throw err;
        }
    }
    throw new Error(`Could not find an available local port starting from ${basePort}`);
}
// Run directly when executed as main entry point
const isMain = process.argv[1] &&
    (process.argv[1].endsWith('index.js') ||
        process.argv[1].endsWith('index.ts') ||
        process.argv[1].endsWith('openround.js') ||
        process.argv[1].endsWith('openround'));
if (isMain) {
    startServer().catch((err) => {
        console.error('[OpenRound] Failed to start server:', err);
        process.exit(1);
    });
}
//# sourceMappingURL=index.js.map