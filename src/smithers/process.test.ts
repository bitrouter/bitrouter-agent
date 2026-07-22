import { describe, expect, it } from 'vitest';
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
});
