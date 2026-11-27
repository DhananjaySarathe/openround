import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveBinary, runProcess } from '../utils/proc.js';
// All presets use the sub-second (~0.75s) KittenTTS engine so VoiceStudio never swaps
// heavy models onto/off MPS/CUDA mid-interview or times out.
export const VOICE_STUDIO_PRESETS = [
    {
        id: 'alex-fast',
        label: 'Alex • Male (Clear & Crisp)',
        speakerName: 'Alex',
        model: 'kittentts',
        voice: 'expr-voice-2-m',
    },
    {
        id: 'sam-warm',
        label: 'Sam • Male (Deep & Calm)',
        speakerName: 'Sam',
        model: 'kittentts',
        voice: 'expr-voice-4-m',
    },
    {
        id: 'liam-calm',
        label: 'Liam • Male (Warm Conversational)',
        speakerName: 'Liam',
        model: 'kittentts',
        voice: 'expr-voice-5-m',
    },
    {
        id: 'maya-clear',
        label: 'Maya • Female (Clear & Natural)',
        speakerName: 'Maya',
        model: 'kittentts',
        voice: 'expr-voice-3-f',
    },
    {
        id: 'elena-bright',
        label: 'Elena • Female (Expressive)',
        speakerName: 'Elena',
        model: 'kittentts',
        voice: 'expr-voice-5-f',
    },
];
export function getVoiceStudioBaseUrl() {
    return (process.env.VOICESTUDIO_URL || 'http://127.0.0.1:3900').replace(/\/+$/, '');
}
function findLocalWhisperModel() {
    if (process.env.OPENROUND_WHISPER_MODEL && existsSync(process.env.OPENROUND_WHISPER_MODEL)) {
        return process.env.OPENROUND_WHISPER_MODEL;
    }
    const home = homedir();
    const candidates = [
        join(home, '.cache', 'whisper', 'ggml-large-v3-turbo-q5_0.bin'),
        join(home, '.cache', 'whisper', 'ggml-large-v3-turbo.bin'),
        join(home, '.cache', 'whisper', 'ggml-base.en.bin'),
        join(home, '.local', 'share', 'whisper', 'ggml-base.en.bin'),
        join(home, 'VoiceStudio', 'models', 'ggml-base.en.bin'),
        join(home, 'Desktop', 'Projects', 'VoiceStudio', 'models', 'ggml-base.en.bin'),
        join(home, 'AppData', 'Local', 'whisper', 'ggml-base.en.bin'),
    ];
    return candidates.find((p) => existsSync(p));
}
let bootAttempted = false;
export async function ensureVoiceStudioAwake() {
    const baseUrl = getVoiceStudioBaseUrl();
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1800);
        const res = await fetch(`${baseUrl}/health`, { signal: ctrl.signal });
        clearTimeout(t);
        if (res.ok)
            return true;
    }
    catch {
        // try auto-starting local VoiceStudio checkout if present
    }
    if (!bootAttempted) {
        bootAttempted = true;
        const vsDir = process.env.VOICESTUDIO_DIR || join(homedir(), 'Desktop', 'Projects', 'VoiceStudio');
        const venvUvicorn = process.platform === 'win32'
            ? join(vsDir, '.venv', 'Scripts', 'uvicorn.exe')
            : join(vsDir, '.venv', 'bin', 'uvicorn');
        if (existsSync(venvUvicorn) && existsSync(join(vsDir, 'backend', 'main.py'))) {
            try {
                const child = spawn(venvUvicorn, ['main:app', '--app-dir', 'backend', '--host', '127.0.0.1', '--port', '3900'], {
                    cwd: vsDir,
                    detached: true,
                    stdio: 'ignore',
                    windowsHide: true,
                });
                child.unref();
            }
            catch {
                // non-fatal
            }
        }
    }
    return false;
}
export async function getVoiceSystemStatus() {
    const vsOnline = await ensureVoiceStudioAwake();
    const hasWhisperCli = Boolean(resolveBinary('whisper-cli') && resolveBinary('ffmpeg') && findLocalWhisperModel());
    return {
        ttsEngine: vsOnline ? 'voicestudio' : 'browser',
        sttEngine: hasWhisperCli ? 'whisper-cpp' : vsOnline ? 'voicestudio' : 'browser',
        voiceStudioOnline: vsOnline,
        presets: VOICE_STUDIO_PRESETS,
        defaultPresetId: VOICE_STUDIO_PRESETS[0].id,
    };
}
// Strict FIFO serialization lock so VoiceStudio's single-GPU worker NEVER receives
// overlapping requests and NEVER returns HTTP 429 Too Many Requests.
let ttsMutex = Promise.resolve();
function runSerializedTts(task) {
    const result = ttsMutex.catch(() => { }).then(task);
    ttsMutex = result.then(() => undefined, () => undefined);
    return result;
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function normalizeSpokenProse(rawText) {
    return rawText
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/([a-zA-Z0-9_-]+)\.(py|ts|tsx|js|jsx|java|cpp|rs|go|sql|cs|json)\b/g, '$1 dot $2')
        .replace(/[*_#>~]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
export async function warmUpVoiceStudio() {
    const online = await ensureVoiceStudioAwake();
    if (!online)
        return;
    await runSerializedTts(async () => {
        try {
            const baseUrl = getVoiceStudioBaseUrl();
            await fetch(`${baseUrl}/v1/audio/speech`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: 'kittentts',
                    voice: 'expr-voice-2-m',
                    input: 'Ready.',
                    response_format: 'wav',
                }),
            });
        }
        catch {
            // non-fatal warmup
        }
    });
}
export async function synthesizeWithVoiceStudio(rawText, presetId = 'alex-fast', signal) {
    const cleanText = normalizeSpokenProse(rawText);
    if (!cleanText)
        return null;
    const online = await ensureVoiceStudioAwake();
    if (!online)
        return null;
    const preset = VOICE_STUDIO_PRESETS.find((p) => p.id === presetId) || VOICE_STUDIO_PRESETS[0];
    const baseUrl = getVoiceStudioBaseUrl();
    return runSerializedTts(async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
            if (signal?.aborted)
                return null;
            try {
                const resp = await fetch(`${baseUrl}/v1/audio/speech`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: preset.model,
                        voice: preset.voice,
                        input: cleanText,
                        response_format: 'wav',
                    }),
                    signal,
                });
                if (resp.ok) {
                    const arr = await resp.arrayBuffer();
                    if (arr.byteLength > 200) {
                        return Buffer.from(arr);
                    }
                }
                // If VoiceStudio was momentarily busy (429 / 503), wait briefly and retry
                if (resp.status === 429 || resp.status === 503 || resp.status >= 500) {
                    await sleep(380 * (attempt + 1));
                    continue;
                }
                return null;
            }
            catch {
                if (signal?.aborted)
                    return null;
                await sleep(300 * (attempt + 1));
            }
        }
        return null;
    });
}
const HALLUCINATION_PATTERNS = [
    /^\[blank_audio\]$/i,
    /^\[music\]$/i,
    /^\[silence\]$/i,
    /^\(blank audio\)$/i,
    /^\(silence\)$/i,
    /^\(keyboard.*?\)$/i,
    /^thank you\.?$/i,
    /^thanks for watching\.?$/i,
    /^you$/i,
];
function cleanTranscriptOutput(raw) {
    const collapsed = raw
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\([^)]*audio[^)]*\)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!collapsed || collapsed.length < 2)
        return '';
    for (const pat of HALLUCINATION_PATTERNS) {
        if (pat.test(collapsed))
            return '';
    }
    return collapsed;
}
export async function transcribeAudioBuffer(audioBytes, mimeExt = 'webm') {
    const start = Date.now();
    if (audioBytes.length < 800) {
        return { text: '', engine: 'none', durationMs: 0 };
    }
    const tempDir = await mkdtemp(join(tmpdir(), 'openround-stt-'));
    const safeExt = mimeExt.replace(/[^a-z0-9]/gi, '') || 'webm';
    const inputPath = join(tempDir, `utterance.${safeExt}`);
    const wav16kPath = join(tempDir, 'utterance_16k.wav');
    try {
        await writeFile(inputPath, audioBytes);
        // Path 1: Ultra-fast local Metal/CPU whisper.cpp (`whisper-cli`) + ffmpeg
        const whisperModel = findLocalWhisperModel();
        if (whisperModel && resolveBinary('whisper-cli') && resolveBinary('ffmpeg')) {
            const ff = await runProcess('ffmpeg', ['-y', '-v', 'error', '-i', inputPath, '-ar', '16000', '-ac', '1', wav16kPath], { timeoutMs: 10_000 });
            if (ff.exitCode === 0) {
                const wRes = await runProcess('whisper-cli', ['-m', whisperModel, '-f', wav16kPath, '-nt', '-np', '-l', 'en'], { timeoutMs: 15_000 });
                if (wRes.exitCode === 0) {
                    const text = cleanTranscriptOutput(wRes.stdout);
                    return {
                        text,
                        engine: 'whisper-cpp',
                        durationMs: Date.now() - start,
                    };
                }
            }
        }
        // Path 2: VoiceStudio local `/v1/audio/transcriptions` endpoint
        const online = await ensureVoiceStudioAwake();
        if (online) {
            const form = new FormData();
            const blob = new Blob([new Uint8Array(audioBytes)], { type: `audio/${safeExt}` });
            form.append('file', blob, `utterance.${safeExt}`);
            form.append('model', 'whisper-1');
            const resp = await fetch(`${getVoiceStudioBaseUrl()}/v1/audio/transcriptions`, {
                method: 'POST',
                body: form,
            });
            if (resp.ok) {
                const json = (await resp.json());
                return {
                    text: cleanTranscriptOutput(json.text || ''),
                    engine: 'voicestudio',
                    durationMs: Date.now() - start,
                };
            }
        }
        return { text: '', engine: 'unavailable', durationMs: Date.now() - start };
    }
    finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => { });
    }
}
//# sourceMappingURL=voiceService.js.map