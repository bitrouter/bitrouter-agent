import { describe, expect, it } from 'vitest';
import { renderSmithersOptimizationMarkdown } from './markdown';

describe('renderSmithersOptimizationMarkdown', () => {
  it('renders deterministic quality, normalized cost, debit, budget, and caveat evidence', () => {
    const report = {
      schemaVersion: 2,
      accepted: true,
      acceptanceFailures: [],
      suite: 'swe-evo',
      routes: {
        strong: 'openai-codex:gpt-5.6-sol',
        economy: 'bitrouter:moonshotai/kimi-k2.7-code',
      },
      evaluationCases: 4,
      trainingCases: 3,
      explorationTargetSelection: {
        strategy: 'normalized_spend',
        requestKey: 'smithers|chat|tool_followup',
        normalizedSpendMicroUsd: 1_000,
      },
      baseline: {
        passedCount: 4,
        caseCount: 4,
        normalizedCostPerSuccessMicroUsd: 10_000,
        normalizedCostMicroUsd: 40_000,
        actualCloudDebitMicroUsd: 0,
      },
      candidate: {
        passedCount: 4,
        caseCount: 4,
        normalizedCostPerSuccessMicroUsd: 7_500,
        normalizedCostMicroUsd: 30_000,
        actualCloudDebitMicroUsd: 2_000,
      },
      evaluation: {
        accepted: true,
        inconclusive: false,
        qualityDrop: 0,
        costReduction: 0.25,
        failures: [],
      },
      budget: {
        maximumMicroUsd: 5_000_000,
        caseBoundMicroUsd: 1_000_000,
        spentMicroUsd: 2_000,
        overshootMicroUsd: 0,
        requestCount: 3,
      },
      cloudBalance: {
        walletDeltaMicroUsd: 2_300,
        requestScopedDebitMicroUsd: 2_000,
        externalConcurrentDebitMicroUsd: 300,
        matched: false,
        walletCoversRequestScopedDebit: true,
      },
      candidatePolicy: {
        path: '/private/policy-candidate.yaml',
        sha256: 'a'.repeat(64),
        deterministic: true,
        lockedTier: 'economy',
        maxDowngradedRequestsPerSession: 3,
      },
      caveats: [
        'Normalized savings do not reduce the Codex subscription cash payment.',
      ],
    };

    const first = renderSmithersOptimizationMarkdown(report as never);
    const second = renderSmithersOptimizationMarkdown(report as never);
    expect(first).toBe(second);
    expect(first).toContain('Normalized cost per success');
    expect(first).toContain('25.00%');
    expect(first).toContain('4 / 4');
    expect(first).toContain('2,000 micro-USD');
    expect(first).toContain('Per-session downgrade budget: 3 requests');
    expect(first).toContain('concurrent external debit: 300 micro-USD');
    expect(first).toContain(
      'do not reduce the Codex subscription cash payment',
    );
  });
});
