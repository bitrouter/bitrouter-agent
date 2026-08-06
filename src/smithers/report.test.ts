import { describe, expect, it } from 'vitest';
import { outcomesJsonl, parseSmithersReport } from './report';

function report() {
  return {
    suiteId: 'release-review',
    summary: { total: 2, passed: 1, failed: 1 },
    results: [
      {
        caseId: 'case-a',
        runId: 'eval-release-case-a',
        status: 'finished',
        passed: true,
        durationMs: 12,
        metadata: { critical: true },
      },
      {
        caseId: 'case-b',
        runId: 'eval-release-case-b',
        status: 'error',
        passed: false,
        durationMs: 8,
        error: 'verifier failed',
        metadata: {},
      },
    ],
  };
}

describe('parseSmithersReport', () => {
  it('parses pass, failure, and critical case metadata', () => {
    const parsed = parseSmithersReport(JSON.stringify(report()));
    expect(parsed.summary).toEqual({ total: 2, passed: 1, failed: 1 });
    expect(parsed.results[0]?.critical).toBe(true);
    expect(parsed.results[1]?.error).toBe('verifier failed');
  });

  it('rejects malformed reports and duplicate stable identities', () => {
    expect(() => parseSmithersReport('{}')).toThrow(/suiteId/);
    const duplicateCase = report();
    duplicateCase.results[1]!.caseId = 'case-a';
    expect(() => parseSmithersReport(JSON.stringify(duplicateCase))).toThrow(
      /duplicate caseId/,
    );
    const duplicateRun = report();
    duplicateRun.results[1]!.runId = 'eval-release-case-a';
    expect(() => parseSmithersReport(JSON.stringify(duplicateRun))).toThrow(
      /duplicate runId/,
    );
  });

  it('rejects a summary that disagrees with case results', () => {
    const inconsistent = report();
    inconsistent.summary.passed = 2;
    expect(() => parseSmithersReport(JSON.stringify(inconsistent))).toThrow(
      /summary/,
    );
  });

  it('emits deterministic binary reward JSONL in report order', () => {
    const first = outcomesJsonl(parseSmithersReport(JSON.stringify(report())));
    const second = outcomesJsonl(parseSmithersReport(JSON.stringify(report())));
    expect(first).toBe(second);
    expect(first.endsWith('\n')).toBe(true);
    expect(
      first
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual([
      {
        session_key: 'eval-release-case-a',
        task_id: 'case-a',
        reward: 1,
      },
      {
        failed_reason: 'verifier failed',
        session_key: 'eval-release-case-b',
        task_id: 'case-b',
        reward: 0,
      },
    ]);
  });
});
