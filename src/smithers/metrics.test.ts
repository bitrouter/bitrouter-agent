import { describe, expect, it } from 'vitest';
import { evaluateCandidate, phaseMetrics } from './metrics';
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

describe('phaseMetrics', () => {
  it('computes quality and settled cost per successful workflow', () => {
    const metrics = phaseMetrics(
      report([
        { id: 'a', passed: true, critical: true },
        { id: 'b', passed: false },
      ]),
      [
        '{"final_charge_micro_usd":120,"status":"succeeded"}',
        '{"final_charge_micro_usd":80,"status":"failed"}',
        '',
      ].join('\n'),
    );

    expect(metrics).toEqual({
      caseCount: 2,
      passedCount: 1,
      passRate: 0.5,
      failedCaseIds: ['b'],
      criticalFailedCaseIds: [],
      meteredRequestCount: 2,
      unknownChargeCount: 0,
      totalCostMicroUsd: 200,
      costPerSuccessMicroUsd: 200,
    });
  });

  it('rejects unknown and invalid charges instead of inventing savings', () => {
    expect(() =>
      phaseMetrics(
        report([{ id: 'a', passed: true }]),
        '{"final_charge_micro_usd":null,"status":"succeeded"}\n',
      ),
    ).toThrow('unknown charge');
    expect(() =>
      phaseMetrics(
        report([{ id: 'a', passed: true }]),
        '{"final_charge_micro_usd":-1}\n',
      ),
    ).toThrow('non-negative integer');
  });
});

describe('evaluateCandidate', () => {
  const baseline = phaseMetrics(
    report([
      { id: 'critical', passed: true, critical: true },
      { id: 'normal', passed: true },
    ]),
    '{"final_charge_micro_usd":100}\n',
  );

  it('accepts a candidate only when every quality and cost gate passes', () => {
    const candidate = phaseMetrics(
      report([
        { id: 'critical', passed: true, critical: true },
        { id: 'normal', passed: true },
      ]),
      '{"final_charge_micro_usd":75}\n',
    );
    expect(evaluateCandidate(baseline, candidate)).toMatchObject({
      accepted: true,
      qualityDrop: 0,
      costReduction: 0.25,
      criticalRegressions: [],
    });
  });

  it('rejects critical regression even when aggregate and cost gates pass', () => {
    const candidate = phaseMetrics(
      report([
        { id: 'critical', passed: false, critical: true },
        { id: 'normal', passed: true },
      ]),
      '{"final_charge_micro_usd":30}\n',
    );
    const result = evaluateCandidate(baseline, candidate, {
      maxQualityDrop: 0.5,
      minCostReduction: 0.2,
    });
    expect(result.accepted).toBe(false);
    expect(result.criticalRegressions).toEqual(['critical']);
    expect(result.failures).toContain('critical-case regression: critical');
  });

  it('rejects quality loss over five points and savings below twenty percent', () => {
    const candidate = phaseMetrics(
      report([
        { id: 'critical', passed: true, critical: true },
        { id: 'normal', passed: false },
      ]),
      '{"final_charge_micro_usd":90}\n',
    );
    const result = evaluateCandidate(baseline, candidate);
    expect(result.accepted).toBe(false);
    expect(result.failures).toEqual([
      'quality drop 0.500000 exceeds 0.050000',
      'cost reduction -0.800000 is below 0.200000',
    ]);
  });
});
