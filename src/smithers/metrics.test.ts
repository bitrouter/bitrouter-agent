import { describe, expect, it } from 'vitest';
import type { SmithersCostPolicy } from './cost';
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

const policy = {
  strong: {
    route: 'openai-codex:gpt-5.6-sol',
    providerId: 'openai-codex',
    modelId: 'gpt-5.6-sol',
    rates: { uncachedInput: 1, cacheRead: 1, cacheWrite: 1, output: 1 },
  },
  economy: {
    route: 'bitrouter:moonshotai/kimi-k2.7-code',
    providerId: 'bitrouter',
    modelId: 'moonshotai/kimi-k2.7-code',
  },
} satisfies SmithersCostPolicy;

function usage(requestId: string, uncachedInput: number): string {
  return JSON.stringify({
    request_id: requestId,
    provider_id: policy.strong.providerId,
    model_id: policy.strong.modelId,
    prompt_tokens: uncachedInput,
    completion_tokens: 0,
    uncached_input_tokens: uncachedInput,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    output_tokens: 0,
    reasoning_tokens: 0,
    usage_origin: 'provider_reported',
    raw_usage: { input_tokens: uncachedInput, output_tokens: 0 },
    final_charge_micro_usd: uncachedInput * 99,
    charge_status: 'computed',
    reconciliation_status: 'not_applicable',
    status: 'succeeded',
  });
}

describe('phaseMetrics', () => {
  it('computes quality and settled cost per successful workflow', () => {
    const metrics = phaseMetrics(
      report([
        { id: 'a', passed: true, critical: true },
        { id: 'b', passed: false },
      ]),
      [
        usage('one', 120),
        usage('two', 80),
        '',
      ].join('\n'),
      policy,
    );

    expect(metrics).toMatchObject({
      caseCount: 2,
      passedCount: 1,
      passRate: 0.5,
      failedCaseIds: ['b'],
      criticalFailedCaseIds: [],
      meteredRequestCount: 2,
      unknownChargeCount: 0,
      totalCostMicroUsd: 200,
      costPerSuccessMicroUsd: 200,
      normalizedCostMicroUsd: 200,
      normalizedCostPerSuccessMicroUsd: 200,
      actualCloudDebitMicroUsd: 0,
      tokens: {
        uncachedInput: 200,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        reasoning: 0,
      },
    });
    expect(metrics.byProvider['openai-codex']?.requests).toBe(2);
  });

  it('marks zero-success phases inconclusive instead of dividing by zero', () => {
    const metrics = phaseMetrics(
      report([{ id: 'a', passed: false }]),
      `${usage('one', 100)}\n`,
      policy,
    );
    expect(metrics.normalizedCostPerSuccessMicroUsd).toBeNull();
    expect(evaluateCandidate(metrics, metrics)).toMatchObject({
      accepted: false,
      inconclusive: true,
      costReduction: null,
    });
  });
});

describe('evaluateCandidate', () => {
  const baseline = phaseMetrics(
    report([
      { id: 'critical', passed: true, critical: true },
      { id: 'normal', passed: true },
    ]),
    `${usage('baseline', 100)}\n`,
    policy,
  );

  it('accepts a candidate only when every quality and cost gate passes', () => {
    const candidate = phaseMetrics(
      report([
        { id: 'critical', passed: true, critical: true },
        { id: 'normal', passed: true },
      ]),
      `${usage('candidate', 75)}\n`,
      policy,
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
      `${usage('candidate', 30)}\n`,
      policy,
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
      `${usage('candidate', 90)}\n`,
      policy,
    );
    const result = evaluateCandidate(baseline, candidate);
    expect(result.accepted).toBe(false);
    expect(result.failures).toEqual([
      'quality drop 0.500000 exceeds 0.050000',
      'cost reduction -0.800000 is below 0.200000',
    ]);
  });

  it('treats maxQualityDrop zero as no lost successful case', () => {
    const candidate = phaseMetrics(
      report([
        { id: 'critical', passed: true, critical: true },
        { id: 'normal', passed: false },
      ]),
      `${usage('candidate', 10)}\n`,
      policy,
    );
    expect(
      evaluateCandidate(baseline, candidate, {
        maxQualityDrop: 0,
        minCostReduction: 0.2,
      }),
    ).toMatchObject({ accepted: false, qualityDrop: 0.5 });
  });
});
