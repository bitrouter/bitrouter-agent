import { describe, expect, it } from 'vitest';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runProcess } from './process';

describe('runProcess', () => {
  it('passes arguments literally without a shell', async () => {
    const value = 'path with spaces; $(echo unsafe)';
    const result = await runProcess(process.execPath, [
      '-e',
      'process.stdout.write(process.argv[1])',
      value,
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(value);
    expect(result.stderr).toBe('');
  });

  it('returns non-zero output instead of discarding it', async () => {
    const result = await runProcess(process.execPath, [
      '-e',
      'process.stdout.write("report"); process.stderr.write("failed"); process.exit(7)',
    ]);
    expect(result.exitCode).toBe(7);
    expect(result.stdout).toBe('report');
    expect(result.stderr).toBe('failed');
    expect(result.timedOut).toBe(false);
  });

  it('terminates a process after the bounded timeout', async () => {
    const result = await runProcess(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      { timeoutMs: 30 },
    );
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  });

  it.skipIf(process.platform === 'win32')(
    'gives supervised processes a private file-creation mask',
    async () => {
      const directory = await mkdtemp(path.join(tmpdir(), 'smithers-umask-'));
      const output = path.join(directory, 'trace.jsonl');

      const result = await runProcess(process.execPath, [
        '-e',
        'require("node:fs").writeFileSync(process.argv[1], "trace")',
        output,
      ]);

      expect(result.exitCode).toBe(0);
      expect((await stat(output)).mode & 0o777).toBe(0o600);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'escalates timeout cleanup across the supervised process group',
    async () => {
      const startedAt = Date.now();
      const result = await runProcess(
        process.execPath,
        [
          '-e',
          [
            'const { spawn } = require("node:child_process");',
            'process.on("SIGTERM", () => {});',
            'spawn(process.execPath, ["-e", "process.on(\\"SIGTERM\\",()=>{});setTimeout(()=>process.exit(0),1200)"], { stdio: "inherit" });',
            'setTimeout(() => process.exit(0), 1200);',
          ].join(''),
        ],
        { timeoutMs: 300, killGraceMs: 30 },
      );

      expect(result.timedOut).toBe(true);
      expect(Date.now() - startedAt).toBeLessThan(800);
    },
  );
});
