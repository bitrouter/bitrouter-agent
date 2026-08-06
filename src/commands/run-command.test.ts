import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Arguments } from 'yargs';

const mocks = vi.hoisted(() => ({
  warn: vi.fn(),
  success: vi.fn(),
  disclose: vi.fn(),
  runSmithersOptimization: vi.fn(),
}));

vi.mock('../config', () => ({
  resolveConfig: () => ({ yes: true }),
}));

vi.mock('../ui', () => ({
  createConsoleUI: () => ({
    disclose: mocks.disclose,
    step: vi.fn(),
    warn: mocks.warn,
    success: mocks.success,
    confirm: vi.fn(async () => true),
  }),
}));

vi.mock('../smithers/config', () => ({
  resolveSmithersOptimizeConfig: () => ({ mode: 'smithers' }),
}));

vi.mock('../smithers/supervisor', () => ({
  runSmithersOptimization: mocks.runSmithersOptimization,
}));

import { runOptimizeCommand } from './run-command';

describe('runOptimizeCommand', () => {
  const originalExitCode = process.exitCode;

  afterEach(() => {
    vi.restoreAllMocks();
    mocks.warn.mockReset();
    mocks.success.mockReset();
    mocks.disclose.mockReset();
    mocks.runSmithersOptimization.mockReset();
    process.exitCode = originalExitCode;
  });

  it('reports acceptance-gate failures when Smithers optimization is rejected', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.runSmithersOptimization.mockResolvedValue({
      accepted: false,
      artifacts: ['/tmp/report.json'],
      report: {
        acceptanceFailures: ['Cloud budget overshoot is non-zero'],
        evaluation: { accepted: true, failures: [] },
      },
    });

    runOptimizeCommand({} as Arguments);

    await vi.waitFor(() => {
      expect(mocks.warn).toHaveBeenCalledWith(
        'Cloud budget overshoot is non-zero',
      );
    });
    expect(process.exitCode).toBe(2);
  });
});
