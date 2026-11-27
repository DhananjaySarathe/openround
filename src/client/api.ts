import type {
  ChatMessage,
  EngineId,
  EnvironmentReport,
  InterviewSession,
  Scorecard,
  SessionConfig,
  SessionSummaryItem,
  TestRunRecord,
  WorkspaceFile,
} from '../shared/types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(data.error || `HTTP ${res.status}`));
  }
  return data as T;
}

export const api = {
  getEnvironment(refresh = false): Promise<EnvironmentReport> {
    return requestJson<EnvironmentReport>(`/api/env${refresh ? '?refresh=1' : ''}`);
  },

  getVoiceStatus(): Promise<{
    ttsEngine: 'voicestudio' | 'browser';
    sttEngine: 'whisper-cpp' | 'voicestudio' | 'browser';
    voiceStudioOnline: boolean;
    presets: Array<{
      id: string;
      label: string;
      speakerName?: string;
      model: string;
      voice: string;
    }>;
    defaultPresetId: string;
  }> {
    return requestJson('/api/voice/status');
  },

  async synthesizeSpeech(
    text: string,
    presetId: string,
    signal?: AbortSignal
  ): Promise<Blob | null> {
    const res = await fetch('/api/voice/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, presetId }),
      signal,
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('audio')) return null;
    return await res.blob();
  },

  async transcribeAudio(
    audioBlob: Blob,
    ext: string
  ): Promise<{ text: string; engine: string; durationMs: number }> {
    const res = await fetch(`/api/voice/transcribe?ext=${encodeURIComponent(ext)}`, {
      method: 'POST',
      headers: { 'Content-Type': audioBlob.type || 'application/octet-stream' },
      body: audioBlob,
    });
    if (!res.ok) {
      return { text: '', engine: 'error', durationMs: 0 };
    }
    return (await res.json()) as { text: string; engine: string; durationMs: number };
  },

  testConnection(
    engine: EngineId,
    model?: string
  ): Promise<{ ok: boolean; latencyMs: number; modelUsed: string; reply: string; error?: string }> {
    return requestJson('/api/env/test', {
      method: 'POST',
      body: JSON.stringify({ engine, model }),
    });
  },

  listSessions(): Promise<{ sessions: SessionSummaryItem[] }> {
    return requestJson('/api/sessions');
  },

  createSession(config: SessionConfig): Promise<{ session: InterviewSession }> {
    return requestJson('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(config),
    });
  },

  getSession(id: string): Promise<{ session: InterviewSession }> {
    return requestJson(`/api/sessions/${encodeURIComponent(id)}`);
  },

  deleteSession(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  saveWorkspace(
    id: string,
    payload: {
      files?: WorkspaceFile[];
      remainingSeconds?: number;
      copilotApply?: { targetFile: string; snippetPreview: string };
    }
  ): Promise<{ session: InterviewSession }> {
    return requestJson(`/api/sessions/${encodeURIComponent(id)}/files`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  runVisibleTests(
    id: string,
    payload: { files: WorkspaceFile[]; remainingSeconds: number }
  ): Promise<{
    testRun: TestRunRecord;
    shouldProactiveCheckIn: boolean;
    session: InterviewSession;
  }> {
    return requestJson(`/api/sessions/${encodeURIComponent(id)}/run-tests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitSession(
    id: string,
    payload: {
      files: WorkspaceFile[];
      remainingSeconds: number;
      cameraSummary?: import('../shared/types').CameraPresenceSummary;
    }
  ): Promise<{ scorecard: Scorecard; session: InterviewSession }> {
    return requestJson(`/api/sessions/${encodeURIComponent(id)}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async startCodeDefense(
    id: string,
    payload: { files: WorkspaceFile[]; remainingSeconds: number },
    callbacks: {
      onToken: (delta: string) => void;
      onDone: (message: ChatMessage, session: InterviewSession) => void;
      onError: (errMsg: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    await streamSsePost(
      `/api/sessions/${encodeURIComponent(id)}/start-defense`,
      payload,
      callbacks,
      signal
    );
  },

  async streamChat(
    id: string,
    payload: {
      channel: 'interviewer' | 'copilot';
      message?: string;
      trigger?:
        | 'user'
        | 'proactive-test'
        | 'proactive-copilot'
        | 'proactive-video'
        | 'defense-start'
        | 'defense-followup';
      videoPresence?: string;
      videoEvent?: string;
      activeFilePath?: string;
      files: WorkspaceFile[];
      remainingSeconds: number;
    },
    callbacks: {
      onToken: (delta: string) => void;
      onDone: (message: ChatMessage, session: InterviewSession) => void;
      onError: (errMsg: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    await streamSsePost(
      `/api/sessions/${encodeURIComponent(id)}/chat`,
      payload,
      callbacks,
      signal
    );
  },
};

async function streamSsePost(
  url: string,
  payload: unknown,
  callbacks: {
    onToken: (delta: string) => void;
    onDone: (message: ChatMessage, session: InterviewSession) => void;
    onError: (errMsg: string) => void;
  },
  externalSignal?: AbortSignal
): Promise<void> {
  const timeoutCtrl = new AbortController();
  let inactivityTimer = setTimeout(() => timeoutCtrl.abort(), 50_000);
  const resetWatchdog = () => {
    clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(() => timeoutCtrl.abort(), 50_000);
  };

  const onExternalAbort = () => timeoutCtrl.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  let settled = false;
  const finishDone = (msg: ChatMessage, sess: InterviewSession) => {
    if (settled) return;
    settled = true;
    callbacks.onDone(msg, sess);
  };
  const finishError = (errText: string) => {
    if (settled) return;
    settled = true;
    callbacks.onError(errText);
  };

  const parseBlock = (block: string) => {
    const lines = block.split('\n');
    let evtType = 'message';
    let dataStr = '';
    for (const l of lines) {
      if (l.startsWith('event:')) evtType = l.slice(6).trim();
      else if (l.startsWith('data:')) dataStr += l.slice(5).trim();
    }
    if (!dataStr) return;
    try {
      const parsed = JSON.parse(dataStr) as Record<string, unknown>;
      if (evtType === 'token' && typeof parsed.delta === 'string') {
        callbacks.onToken(parsed.delta);
      } else if (evtType === 'done') {
        finishDone(parsed.message as ChatMessage, parsed.session as InterviewSession);
      } else if (evtType === 'error') {
        finishError(String(parsed.error || 'AI CLI error'));
      }
    } catch {
      // ignore partial event
    }
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: timeoutCtrl.signal,
    });

    if (!res.ok || !res.body) {
      const errObj = (await res.json().catch(() => ({}))) as { error?: string };
      finishError(errObj.error || `Stream request failed (${res.status})`);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      resetWatchdog();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const b of buffer.split('\n\n')) {
            if (b.trim()) parseBlock(b);
          }
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        parseBlock(block);
      }
    }

    if (!settled && !externalSignal?.aborted) {
      finishError('Interviewer stream closed unexpectedly — ready to continue.');
    }
  } catch (err) {
    if (externalSignal?.aborted) {
      return;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    finishError(
      rawMsg.toLowerCase().includes('abort')
        ? 'Interviewer response timed out — ready for your next answer.'
        : `Connection interrupted (${rawMsg}). Ready to continue.`
    );
  } finally {
    clearTimeout(inactivityTimer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
