import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateStructuredJson } from '../ai/adapters.js';
import { detectEnvironment, normalizeLanguageId } from '../env/detector.js';
import { syncWorkspaceFilesToDisk } from '../store.js';
import { stripAnsi } from '../utils/jsonRepair.js';
import { resolveBinary, runProcess } from '../utils/proc.js';
async function runNativeSandbox(langId, sandboxDir, testFiles) {
    const envReport = await detectEnvironment();
    const rt = envReport.runtimes.find((r) => r.id === langId);
    if (!rt || !rt.installed) {
        return null;
    }
    const allEntries = await readdir(sandboxDir);
    const primaryTest = testFiles[0]?.path || allEntries[0];
    const timeoutMs = 12_000;
    if (langId === 'python') {
        const pyCmd = resolveBinary('python3') ? 'python3' : resolveBinary('python') ? 'python' : 'py';
        const args = pyCmd === 'py' ? ['-3', primaryTest] : [primaryTest];
        return runProcess(pyCmd, args, { cwd: sandboxDir, timeoutMs });
    }
    if (langId === 'javascript') {
        return runProcess('node', [primaryTest], { cwd: sandboxDir, timeoutMs });
    }
    if (langId === 'typescript') {
        if (resolveBinary('tsx')) {
            return runProcess('tsx', [primaryTest], { cwd: sandboxDir, timeoutMs });
        }
        return runProcess('node', ['--experimental-strip-types', primaryTest], {
            cwd: sandboxDir,
            timeoutMs,
        });
    }
    if (langId === 'cpp') {
        const compiler = resolveBinary('g++') ? 'g++' : 'clang++';
        const cppFiles = allEntries.filter((f) => /\.(cpp|cc|cxx)$/i.test(f));
        const binName = process.platform === 'win32' ? 'test_runner.exe' : './test_runner';
        const compileRes = await runProcess(compiler, ['-std=c++17', '-O1', ...cppFiles, '-o', 'test_runner'], { cwd: sandboxDir, timeoutMs: 15_000 });
        if (compileRes.exitCode !== 0) {
            return {
                exitCode: compileRes.exitCode,
                stdout: compileRes.stdout,
                stderr: `Compilation failed:\n${compileRes.stderr}`,
                timedOut: compileRes.timedOut,
                durationMs: compileRes.durationMs,
            };
        }
        const execRes = await runProcess(binName, [], { cwd: sandboxDir, timeoutMs });
        return {
            ...execRes,
            durationMs: compileRes.durationMs + execRes.durationMs,
        };
    }
    if (langId === 'java') {
        const javaFiles = allEntries.filter((f) => f.endsWith('.java'));
        const compileRes = await runProcess('javac', javaFiles, {
            cwd: sandboxDir,
            timeoutMs: 15_000,
        });
        if (compileRes.exitCode !== 0) {
            return {
                exitCode: compileRes.exitCode,
                stdout: compileRes.stdout,
                stderr: `Java compilation failed:\n${compileRes.stderr}`,
                timedOut: compileRes.timedOut,
                durationMs: compileRes.durationMs,
            };
        }
        const mainClass = primaryTest.replace(/\.java$/i, '').replace(/[/\\]/g, '.');
        const execRes = await runProcess('java', [mainClass], { cwd: sandboxDir, timeoutMs });
        return {
            ...execRes,
            durationMs: compileRes.durationMs + execRes.durationMs,
        };
    }
    if (langId === 'go') {
        if (allEntries.some((f) => f.endsWith('_test.go'))) {
            return runProcess('go', ['test', '-v', './...'], { cwd: sandboxDir, timeoutMs: 15_000 });
        }
        const goFiles = allEntries.filter((f) => f.endsWith('.go'));
        return runProcess('go', ['run', ...goFiles], { cwd: sandboxDir, timeoutMs: 15_000 });
    }
    if (langId === 'rust') {
        const binOut = process.platform === 'win32' ? 'runner.exe' : './runner';
        const compileRes = await runProcess('rustc', [primaryTest, '-o', 'runner'], {
            cwd: sandboxDir,
            timeoutMs: 15_000,
        });
        if (compileRes.exitCode !== 0) {
            return {
                exitCode: compileRes.exitCode,
                stdout: compileRes.stdout,
                stderr: `Rust compilation failed:\n${compileRes.stderr}`,
                timedOut: compileRes.timedOut,
                durationMs: compileRes.durationMs,
            };
        }
        const execRes = await runProcess(binOut, [], { cwd: sandboxDir, timeoutMs });
        return { ...execRes, durationMs: compileRes.durationMs + execRes.durationMs };
    }
    if (langId === 'sql') {
        // Support SQLite CLI or Python's built-in sqlite3 module
        if (resolveBinary('sqlite3') && primaryTest.endsWith('.sql')) {
            const solSql = allEntries.filter((f) => f.endsWith('.sql') && f !== primaryTest);
            const combinedRead = [...solSql, primaryTest].map((f) => `.read ${f}`).join('\n');
            return runProcess('sqlite3', [':memory:'], {
                cwd: sandboxDir,
                stdin: `.bail on\n${combinedRead}\n`,
                timeoutMs,
            });
        }
        if (primaryTest.endsWith('.py')) {
            const pyCmd = resolveBinary('python3') ? 'python3' : 'python';
            return runProcess(pyCmd, [primaryTest], { cwd: sandboxDir, timeoutMs });
        }
        if (resolveBinary('python3') || resolveBinary('python')) {
            const pyCmd = resolveBinary('python3') ? 'python3' : 'python';
            const solFiles = allEntries.filter((f) => f.endsWith('.sql') && f !== primaryTest);
            const inlineRunner = [
                'import sqlite3, pathlib, sys',
                'conn = sqlite3.connect(":memory:")',
                `for fname in ${JSON.stringify([...solFiles, primaryTest])}:`,
                '    sql = pathlib.Path(fname).read_text(encoding="utf-8")',
                '    conn.executescript(sql)',
                'print("SQL script executed cleanly.")',
            ].join('\n');
            return runProcess(pyCmd, ['-c', inlineRunner], { cwd: sandboxDir, timeoutMs });
        }
    }
    if (langId === 'ruby') {
        return runProcess('ruby', [primaryTest], { cwd: sandboxDir, timeoutMs });
    }
    if (langId === 'php') {
        return runProcess('php', [primaryTest], { cwd: sandboxDir, timeoutMs });
    }
    if (langId === 'csharp') {
        return runProcess('dotnet', ['test'], { cwd: sandboxDir, timeoutMs: 25_000 });
    }
    return null;
}
async function runAiFallbackExecution(opts) {
    const start = Date.now();
    const filesBlock = [...opts.solutionFiles, ...opts.testFiles]
        .map((f) => `### FILE: ${f.path}\n\`\`\`\n${f.content}\n\`\`\``)
        .join('\n\n');
    const prompt = `You are a deterministic compiler and test execution engine for ${opts.language}.
A local compiler/runtime for ${opts.language} is not installed on this machine, so carefully trace and mentally execute the candidate's code against EVERY test assertion in the ${opts.scope} test files below.

Be 100% honest and exact:
- Check syntax errors, type errors, compilation errors, runtime exceptions, infinite loops, and exact assertion outputs.
- Do NOT pass code that contains unimplemented stubs, TODOs, syntax errors, or wrong outputs.

Problem context: ${opts.problemSummary || 'Coding interview task'}

${filesBlock}

Return ONLY a valid JSON object matching this exact schema:
{
  "passed": boolean,
  "stdout": "simulated test runner console output listing each test case PASS/FAIL",
  "stderr": "compiler/runtime error trace if any, otherwise empty string",
  "summary": "e.g. 4/4 visible tests passed (AI-verified) or 2/4 tests failed: edge case on empty input"
}`;
    const { data } = await generateStructuredJson({
        engine: opts.engine,
        model: opts.model,
        prompt,
        timeoutMs: 60_000,
    }, (raw) => {
        const obj = raw;
        if (typeof obj?.passed !== 'boolean') {
            throw new Error('Missing boolean "passed" field');
        }
        return {
            passed: obj.passed,
            stdout: String(obj.stdout ?? ''),
            stderr: String(obj.stderr ?? ''),
            summary: String(obj.summary ?? (obj.passed ? 'All tests passed (AI-verified)' : 'Tests failed (AI-verified)')),
        };
    });
    return {
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        scope: opts.scope,
        executionMode: 'ai-fallback',
        passed: data.passed,
        exitCode: data.passed ? 0 : 1,
        durationMs: Date.now() - start,
        stdout: `[AI-Reviewed Execution — local ${opts.language} compiler not detected]\n${data.stdout}`.trim(),
        stderr: data.stderr,
        summary: data.summary,
    };
}
export async function executeTestSuite(opts) {
    const langId = normalizeLanguageId(opts.language);
    const sandboxDir = await mkdtemp(join(tmpdir(), `openround-run-${opts.scope}-`));
    try {
        await syncWorkspaceFilesToDisk(sandboxDir, [...opts.solutionFiles, ...opts.testFiles]);
        const nativeRes = await runNativeSandbox(langId, sandboxDir, opts.testFiles);
        if (!nativeRes) {
            return await runAiFallbackExecution(opts);
        }
        const stdout = stripAnsi(nativeRes.stdout).trim();
        const stderr = nativeRes.timedOut
            ? `Execution timed out after 12 seconds (possible infinite loop or blocking call).\n${stripAnsi(nativeRes.stderr).trim()}`.trim()
            : stripAnsi(nativeRes.stderr).trim();
        const passed = !nativeRes.timedOut && nativeRes.exitCode === 0;
        let summary = passed
            ? `All ${opts.scope} tests passed (${nativeRes.durationMs}ms)`
            : nativeRes.timedOut
                ? `Timed out (>12s)`
                : `${opts.scope === 'hidden' ? 'Hidden' : 'Visible'} tests failed (exit code ${nativeRes.exitCode})`;
        const passCountMatch = stdout.match(/(\d+\s*\/\s*\d+\s*(?:tests?\s*)?passed)/i);
        if (passCountMatch?.[1]) {
            summary = `${passCountMatch[1]} (${nativeRes.durationMs}ms)`;
        }
        return {
            id: randomUUID(),
            timestamp: new Date().toISOString(),
            scope: opts.scope,
            executionMode: 'local',
            passed,
            exitCode: nativeRes.exitCode,
            durationMs: nativeRes.durationMs,
            stdout,
            stderr,
            summary,
        };
    }
    finally {
        await rm(sandboxDir, { recursive: true, force: true }).catch(() => { });
    }
}
//# sourceMappingURL=codeRunner.js.map