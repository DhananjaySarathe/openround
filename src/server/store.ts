import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import type {
  InterviewSession,
  SessionSummaryItem,
  StoredInterviewSession,
  WorkspaceFile,
} from '../shared/types.js';

export function getDataRoot(): string {
  if (process.env.OPENROUND_HOME) {
    return process.env.OPENROUND_HOME;
  }
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'openround');
  }
  return join(homedir(), '.openround');
}

export function getSessionsDir(): string {
  return join(getDataRoot(), 'sessions');
}

export function getWorkspacesDir(): string {
  return join(getDataRoot(), 'workspaces');
}

export function getSessionWorkspaceDir(sessionId: string): string {
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '');
  return join(getWorkspacesDir(), safeId);
}

export function sanitizeRelativePath(relPath: string): string {
  const cleaned = normalize(relPath.replace(/\\/g, '/')).replace(/^(\.\.(\/|\\|$))+/, '');
  const parts = cleaned.split(/[/\\]/).filter((p) => p && p !== '.' && p !== '..');
  if (parts.length === 0) {
    return 'solution.txt';
  }
  return parts.join('/');
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await rename(tmpPath, filePath);
}

const sessionLocks = new Map<string, Promise<void>>();

export async function mutateSession(
  sessionId: string,
  mutator: (latest: StoredInterviewSession) => Promise<void> | void
): Promise<StoredInterviewSession | null> {
  const prev = sessionLocks.get(sessionId) || Promise.resolve();
  let result: StoredInterviewSession | null = null;

  const next = prev
    .catch(() => {})
    .then(async () => {
      const latest = await loadSession(sessionId);
      if (!latest) {
        result = null;
        return;
      }
      await mutator(latest);
      await saveSession(latest);
      result = latest;
    });

  sessionLocks.set(sessionId, next);
  await next;
  if (sessionLocks.get(sessionId) === next) {
    sessionLocks.delete(sessionId);
  }
  return result;
}

export async function saveSession(session: StoredInterviewSession): Promise<void> {
  session.updatedAt = new Date().toISOString();
  const filePath = join(getSessionsDir(), `${session.id}.json`);
  await atomicWriteJson(filePath, session);
}

export async function loadSession(sessionId: string): Promise<StoredInterviewSession | null> {
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '');
  const filePath = join(getSessionsDir(), `${safeId}.json`);
  if (!existsSync(filePath)) return null;
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw) as StoredInterviewSession;
  } catch {
    return null;
  }
}

export async function deleteSession(sessionId: string): Promise<boolean> {
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '');
  const filePath = join(getSessionsDir(), `${safeId}.json`);
  const wsDir = getSessionWorkspaceDir(safeId);
  await rm(filePath, { force: true });
  await rm(wsDir, { recursive: true, force: true });
  return true;
}

export async function listSessionSummaries(): Promise<SessionSummaryItem[]> {
  const dir = getSessionsDir();
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir);
  const summaries: SessionSummaryItem[] = [];

  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = await readFile(join(dir, name), 'utf8');
      const s = JSON.parse(raw) as StoredInterviewSession;
      let weakestSubScore: string | undefined;
      if (s.scorecard?.subScores?.length) {
        const sorted = [...s.scorecard.subScores].sort((a, b) => a.score - b.score);
        weakestSubScore = sorted[0]?.label;
      }
      summaries.push({
        id: s.id,
        createdAt: s.createdAt,
        completedAt: s.completedAt,
        status: s.status,
        title: s.title,
        config: s.config,
        overallScore: s.scorecard?.overallScore,
        readiness: s.scorecard?.readiness,
        weakestSubScore,
      });
    } catch {
      // skip corrupted file
    }
  }

  return summaries.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function syncWorkspaceFilesToDisk(
  targetDir: string,
  files: WorkspaceFile[]
): Promise<void> {
  await rm(targetDir, { recursive: true, force: true });
  await mkdir(targetDir, { recursive: true });
  for (const f of files) {
    const safeRel = sanitizeRelativePath(f.path);
    const dest = join(targetDir, safeRel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, f.content, 'utf8');
  }
}

export function toPublicSession(stored: StoredInterviewSession): InterviewSession {
  const { hiddenTestFiles, rubric, ...rest } = stored;
  if (stored.status === 'completed') {
    return {
      ...rest,
      revealedRubric: rubric,
      revealedHiddenTestFiles: hiddenTestFiles,
    };
  }
  return rest;
}
