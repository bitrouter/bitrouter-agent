import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertComparableEvaluationSet,
  filterUsageForTraces,
  runSmithersOptimization,
  selectExplorationTarget,
  validatePhaseEvidence,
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
      bitrouterBin: path.join(outDir, 'missing-bitrouter'),
      smithersBin: 'smithers',
    };
    await expect(runSmithersOptimization(config)).rejects.toThrow(/ENOENT/);
    if (process.platform !== 'win32') {
      expect(
        (await stat(path.join(outDir, 'smithers-optimization'))).mode & 0o777,
      ).toBe(0o700);
    }
    await expect(runSmithersOptimization(config)).rejects.toThrow(
      'refusing to reuse existing Smithers optimization run directory',
    );
  });
});

describe('phase evidence validation', () => {
  it('projects overlapping time-window usage onto exact trace request ids', () => {
    const traces = [{ id: 'current-1' }, { id: 'current-2' }]
      .map((row) => JSON.stringify(row))
      .join('\n');
    const usage = [
      { request_id: 'previous' },
      { request_id: 'current-1' },
      { request_id: 'current-2' },
    ]
      .map((row) => JSON.stringify(row))
      .join('\n');

    expect(filterUsageForTraces(`${usage}\n`, `${traces}\n`)).toBe(
      `${JSON.stringify({ request_id: 'current-1' })}\n${JSON.stringify({ request_id: 'current-2' })}\n`,
    );
    expect(() =>
      filterUsageForTraces(
        `${JSON.stringify({ request_id: 'current-1' })}\n`,
        `${traces}\n`,
      ),
    ).toThrow('trace request ids missing metering usage: current-2');
  });

  it('fails closed when the BitRouter integrity validator rejects missing usage', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'smithers-evidence-'));
    const bitrouterBin = path.join(directory, 'fake-bitrouter');
    await writeFile(
      bitrouterBin,
      [
        '#!/usr/bin/env node',
        'const fs = require("node:fs");',
        'const index = process.argv.indexOf("--cloud-usage");',
        'const usage = fs.readFileSync(process.argv[index + 1], "utf8");',
        'if (!usage.trim()) {',
        '  console.error("benchmark integrity: trace/usage request ids differ");',
        '  process.exit(2);',
        '}',
      ].join('\n'),
      { mode: 0o700 },
    );
    const tracesPath = path.join(directory, 'traces.jsonl');
    const decisionsPath = path.join(directory, 'decisions.jsonl');
    const usagePath = path.join(directory, 'usage.jsonl');
    await writeFile(tracesPath, '{"request_id":"req-1"}\n');
    await writeFile(decisionsPath, '{"request_id":"req-1"}\n');
    await writeFile(usagePath, '');

    await expect(
      validatePhaseEvidence(
        {
          bitrouterBin,
          suite: 'suite',
        },
        { directory },
        {
          report: report([{ id: 'a', passed: true }]),
          tracesPath,
          decisionsPath,
          usagePath,
        },
        'holdout',
      ),
    ).rejects.toThrow('benchmark integrity: trace/usage request ids differ');
  });
});
