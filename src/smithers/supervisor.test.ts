import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertComparableEvaluationSet,
  runSmithersOptimization,
  selectExplorationTarget,
} from './supervisor';
import type { SmithersEvalReport } from './report';

function report(
  rows: Array<{ id: string; passed: boolean; critical?: boolean }>,
): SmithersEvalReport {
  const passed = rows.filter((row) => row.passed).length;
  return {
    suiteId: 'suite',
    summary: { total: rows.length, passed, failed: rows.length - passed },
    results: rows.map((row) => ({
      caseId: row.id,
      runId: `run-${row.id}`,
      status: row.passed ? 'passed' : 'failed',
      passed: row.passed,
      durationMs: 1,
      critical: row.critical ?? false,
      metadata: row.critical ? { critical: true } : {},
    })),
  };
}

describe('selectExplorationTarget', () => {
  it('chooses the most frequent qualified unpinned key with lexical tie-break', () => {
    const jsonl = [
      { request_key: 'z', request_qualified: true, pinned: false },
      { request_key: 'a', request_qualified: true, pinned: false },
      { request_key: 'z', request_qualified: true, pinned: false },
      { request_key: 'a', request_qualified: true, pinned: false },
      { request_key: 'ignored', request_qualified: false, pinned: false },
      { request_key: 'pinned', request_qualified: true, pinned: true },
      {
        request_key: 'baseline-static',
        request_qualified: false,
        pinned: false,
        static_tier: 'strong',
        selected_tier: 'strong',
      },
    ]
      .map((row) => JSON.stringify(row))
      .join('\n');
    expect(selectExplorationTarget(`${jsonl}\n`)).toBe('a');
  });

  it('fails closed when baseline produced no eligible policy decision', () => {
    expect(() =>
      selectExplorationTarget(
        '{"request_key":"x","request_qualified":false,"pinned":false}\n',
      ),
    ).toThrow('no qualified, unpinned request key');
  });
});

describe('assertComparableEvaluationSet', () => {
  it('requires identical case identity and critical classification', () => {
    const baseline = report([
      { id: 'a', passed: true, critical: true },
      { id: 'b', passed: true },
    ]);
    expect(() =>
      assertComparableEvaluationSet(
        baseline,
        report([
          { id: 'b', passed: false },
          { id: 'a', passed: true, critical: true },
        ]),
        2,
        30,
      ),
    ).not.toThrow();
    expect(() =>
      assertComparableEvaluationSet(
        baseline,
        report([
          { id: 'a', passed: true },
          { id: 'b', passed: true },
        ]),
        2,
        30,
      ),
    ).toThrow('case identity/critical metadata differ');
  });

  it('enforces the configured fixed evaluation-set size', () => {
    const one = report([{ id: 'a', passed: true }]);
    expect(() => assertComparableEvaluationSet(one, one, 20, 30)).toThrow(
      'between 20 and 30 cases',
    );
  });
});

describe('run directory admission', () => {
  it('atomically refuses to reuse an experiment directory after a failed run', async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), 'smithers-supervisor-'));
    const config = {
      workflow: '/missing/workflow.tsx',
      evaluationCases: '/missing/cases.jsonl',
      suite: 'suite',
      outDir,
      bitrouterConfig: '/missing/bitrouter.yaml',
      bitrouterBin: 'bitrouter',
      smithersBin: 'smithers',
    };
    await expect(runSmithersOptimization(config)).rejects.toThrow(/ENOENT/);
    await expect(runSmithersOptimization(config)).rejects.toThrow(
      'refusing to reuse existing Smithers optimization run directory',
    );
  });
});
