import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StoredInterviewSession } from '../src/shared/types.js';
import { summarizeCodeDiff } from '../src/server/ai/orchestrator.js';
import { detectEnvironment, normalizeLanguageId } from '../src/server/env/detector.js';
import { startServer } from '../src/server/index.js';
import { executeTestSuite } from '../src/server/runner/codeRunner.js';
import {
  loadSession,
  mutateSession,
  sanitizeRelativePath,
  saveSession,
  toPublicSession,
} from '../src/server/store.js';
import { extractJsonObject } from '../src/server/utils/jsonRepair.js';

describe('OpenRound Core Verification Suite', () => {
  let tempHome = '';

  beforeAll(async () => {
    tempHome = await mkdtemp(join(tmpdir(), 'openround-test-home-'));
    process.env.OPENROUND_HOME = tempHome;
  });

  afterAll(async () => {
    if (tempHome) {
      await rm(tempHome, { recursive: true, force: true });
    }
  });

  it('repairs malformed LLM JSON (fences, ANSI, trailing commas, raw newlines in strings)', () => {
    const messy = `\u001b[32mHere is your workspace JSON:\u001b[0m
\`\`\`json
{
  "title": "Rate Limiter",
  "brief": "Line 1
Line 2 with tab\there",
  "items": [1, 2, 3,],
}
\`\`\`
Hope this helps!`;

    const parsed = extractJsonObject<{ title: string; brief: string; items: number[] }>(messy);
    expect(parsed.title).toBe('Rate Limiter');
    expect(parsed.brief).toContain('Line 1\nLine 2');
    expect(parsed.items).toEqual([1, 2, 3]);
  });

  it('sanitizes workspace relative paths safely across Windows and POSIX separators', () => {
    expect(sanitizeRelativePath('../../etc/passwd')).toBe('etc/passwd');
    expect(sanitizeRelativePath('..\\..\\Windows\\System32\\cmd.exe')).toBe(
      'Windows/System32/cmd.exe'
    );
    expect(sanitizeRelativePath('src\\services\\limiter.ts')).toBe('src/services/limiter.ts');
    expect(normalizeLanguageId('C++')).toBe('cpp');
    expect(normalizeLanguageId('PostgreSQL')).toBe('sql');
  });

  it('hides private rubric and hidden test files during active sessions and reveals after completion', async () => {
    const sample: StoredInterviewSession = {
      id: 'ses_privacy_check',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'active',
      config: {
        language: 'Python',
        track: 'DSA & Algorithms',
        mode: 'interviewer',
        difficulty: 'sde1',
        durationMinutes: 30,
        engine: 'opencode',
      },
      title: 'Two Sum Variants',
      summary: 'Find pair indices',
      problemBriefMarkdown: '## Brief',
      starterFiles: [{ path: 'solution.py', content: 'def solve(nums):\n    return []\n' }],
      files: [{ path: 'solution.py', content: 'def solve(nums):\n    return [0, 1]\n' }],
      hiddenTestFiles: [{ path: 'test_hidden.py', content: 'assert True', isTest: true }],
      rubric: {
        expectedApproach: 'Hash map in single pass',
        targetTimeComplexity: 'O(N)',
        targetSpaceComplexity: 'O(N)',
        keyEdgeCases: ['Duplicates'],
        probingQuestions: ['Why O(N)?'],
        hintsLadder: ['Use a dictionary'],
      },
      remainingSeconds: 1800,
      testRuns: [],
      messages: [],
      copilotEvents: [],
    };

    await saveSession(sample);
    const loaded = await loadSession('ses_privacy_check');
    expect(loaded).not.toBeNull();

    const activePublic = toPublicSession(loaded!) as Record<string, unknown>;
    expect(activePublic.hiddenTestFiles).toBeUndefined();
    expect(activePublic.rubric).toBeUndefined();
    expect(activePublic.revealedRubric).toBeUndefined();

    loaded!.status = 'completed';
    const completedPublic = toPublicSession(loaded!);
    expect(completedPublic.revealedRubric?.targetTimeComplexity).toBe('O(N)');
    expect(completedPublic.revealedHiddenTestFiles).toHaveLength(1);

    const diff = summarizeCodeDiff(sample.starterFiles, sample.files);
    expect(diff).toContain('Modified solution.py');

    // Concurrent mutateSession updates must serialize without losing either update
    await Promise.all([
      mutateSession('ses_privacy_check', async (s) => {
        await new Promise((r) => setTimeout(r, 25));
        s.messages.push({
          id: 'm1',
          channel: 'interviewer',
          role: 'assistant',
          content: 'Checking ownership',
          timestamp: new Date().toISOString(),
        });
      }),
      mutateSession('ses_privacy_check', async (s) => {
        s.testRuns.push({
          id: 't1',
          timestamp: new Date().toISOString(),
          scope: 'visible',
          executionMode: 'local',
          passed: true,
          exitCode: 0,
          durationMs: 12,
          stdout: 'PASS',
          stderr: '',
          summary: 'All visible tests passed',
        });
      }),
    ]);

    const afterConcurrent = await loadSession('ses_privacy_check');
    expect(afterConcurrent?.messages).toHaveLength(1);
    expect(afterConcurrent?.testRuns).toHaveLength(1);
  });

  it('detects installed AI CLIs and accurately filters OS compiler stubs', async () => {
    const report = await detectEnvironment(true);
    expect(['macos', 'windows', 'linux']).toContain(report.os);

    const py = report.runtimes.find((r) => r.id === 'python');
    const ts = report.runtimes.find((r) => r.id === 'typescript');
    expect(py?.installed).toBe(true);
    expect(ts?.installed).toBe(true);

    // Every runtime must cleanly specify either local or ai-fallback
    for (const rt of report.runtimes) {
      expect(rt.executionMode).toBe(rt.installed ? 'local' : 'ai-fallback');
    }
  }, 20_000);

  it('executes Python, TypeScript, C++, and SQL test suites natively in isolated sandboxes', async () => {
    // 1. Python pass + fail check
    const pyFail = await executeTestSuite({
      language: 'Python',
      solutionFiles: [{ path: 'solution.py', content: 'def add(a, b):\n    return a - b\n' }],
      testFiles: [
        {
          path: 'test_visible.py',
          content: 'from solution import add\nassert add(2, 3) == 5, "Expected 5"\nprint("PASS")\n',
          isTest: true,
        },
      ],
      scope: 'visible',
      engine: 'opencode',
    });
    expect(pyFail.executionMode).toBe('local');
    expect(pyFail.passed).toBe(false);

    const pyPass = await executeTestSuite({
      language: 'Python',
      solutionFiles: [{ path: 'solution.py', content: 'def add(a, b):\n    return a + b\n' }],
      testFiles: [
        {
          path: 'test_visible.py',
          content: 'from solution import add\nassert add(2, 3) == 5\nprint("1/1 tests passed")\n',
          isTest: true,
        },
      ],
      scope: 'visible',
      engine: 'opencode',
    });
    expect(pyPass.passed).toBe(true);
    expect(pyPass.summary).toContain('1/1 tests passed');

    // 2. TypeScript native execution
    const tsPass = await executeTestSuite({
      language: 'TypeScript',
      solutionFiles: [
        {
          path: 'solution.ts',
          content: 'export function doubleAll(xs: number[]): number[] { return xs.map((x) => x * 2); }\n',
        },
      ],
      testFiles: [
        {
          path: 'test_visible.ts',
          content:
            'import assert from "node:assert/strict";\nimport { doubleAll } from "./solution.ts";\nassert.deepEqual(doubleAll([1, 3]), [2, 6]);\nconsole.log("PASS TS");\n',
          isTest: true,
        },
      ],
      scope: 'visible',
      engine: 'opencode',
    });
    expect(tsPass.executionMode).toBe('local');
    expect(tsPass.passed).toBe(true);

    // 3. C++ compilation & execution
    const cppPass = await executeTestSuite({
      language: 'C++',
      solutionFiles: [
        {
          path: 'solution.hpp',
          content: '#pragma once\ninline int square(int x) { return x * x; }\n',
        },
      ],
      testFiles: [
        {
          path: 'test_visible.cpp',
          content:
            '#include <cassert>\n#include <iostream>\n#include "solution.hpp"\nint main() { assert(square(4) == 16); std::cout << "PASS CPP\\n"; return 0; }\n',
          isTest: true,
        },
      ],
      scope: 'hidden',
      engine: 'opencode',
    });
    expect(cppPass.executionMode).toBe('local');
    expect(cppPass.passed).toBe(true);

    // 4. SQL execution with trigger assertion
    const sqlPass = await executeTestSuite({
      language: 'SQL',
      solutionFiles: [
        {
          path: 'schema.sql',
          content:
            'CREATE TABLE users(id INT, active INT);\nINSERT INTO users VALUES (1, 1), (2, 0), (3, 1);\n',
        },
        {
          path: 'solution.sql',
          content: 'CREATE VIEW active_users AS SELECT id FROM users WHERE active = 1;\n',
        },
      ],
      testFiles: [
        {
          path: 'test_visible.sql',
          content:
            "CREATE TEMP TABLE _chk(id INT);\nCREATE TEMP TRIGGER t1 BEFORE INSERT ON _chk WHEN (SELECT COUNT(*) FROM active_users) != 2 BEGIN SELECT RAISE(ABORT, 'Expected 2 active users'); END;\nINSERT INTO _chk VALUES (1);\nSELECT 'PASS SQL';\n",
          isTest: true,
        },
      ],
      scope: 'visible',
      engine: 'opencode',
    });
    expect(sqlPass.executionMode).toBe('local');
    expect(sqlPass.passed).toBe(true);
  }, 30_000);

  it('serves REST endpoints and runs workspace tests over HTTP', async () => {
    const srv = await startServer({ port: 0, autoOpen: false });
    try {
      const envRes = await fetch(`${srv.url}/api/env`);
      expect(envRes.status).toBe(200);
      const envJson = (await envRes.json()) as { nodeVersion: string };
      expect(envJson.nodeVersion).toContain('v');

      const runRes = await fetch(`${srv.url}/api/sessions/ses_privacy_check/run-tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: [
            { path: 'solution.py', content: 'def solve(nums):\n    return sum(nums)\n' },
            {
              path: 'test_visible.py',
              content: 'from solution import solve\nassert solve([2, 5]) == 7\nprint("PASS HTTP")\n',
              isTest: true,
            },
          ],
          remainingSeconds: 1720,
        }),
      });
      expect(runRes.status).toBe(200);
      const runJson = (await runRes.json()) as { testRun: { passed: boolean; stdout: string } };
      expect(runJson.testRun.passed).toBe(true);
      expect(runJson.testRun.stdout).toContain('PASS HTTP');

      // Verify VoiceStudio neural TTS + Whisper STT roundtrip when VoiceStudio is running locally
      const voiceStRes = await fetch(`${srv.url}/api/voice/status`);
      expect(voiceStRes.status).toBe(200);
      const voiceSt = (await voiceStRes.json()) as {
        voiceStudioOnline: boolean;
        sttEngine: string;
      };

      if (voiceSt.voiceStudioOnline) {
        const speakRes = await fetch(`${srv.url}/api/voice/speak`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: 'Walk me through your rate limiter edge cases.',
            presetId: 'alex-fast',
          }),
        });
        expect(speakRes.status).toBe(200);
        const wavArrayBuf = await speakRes.arrayBuffer();
        expect(wavArrayBuf.byteLength).toBeGreaterThan(15_000);

        if (voiceSt.sttEngine !== 'browser') {
          const sttRes = await fetch(`${srv.url}/api/voice/transcribe?ext=wav`, {
            method: 'POST',
            headers: { 'Content-Type': 'audio/wav' },
            body: wavArrayBuf,
          });
          expect(sttRes.status).toBe(200);
          const sttJson = (await sttRes.json()) as { text: string };
          expect(sttJson.text.toLowerCase()).toContain('rate');
        }
      }
    } finally {
      await srv.close();
    }
  }, 30_000);
});
