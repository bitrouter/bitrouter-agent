import { describe, it, expect } from 'vitest';
import {
  renderOptimizerReport,
  buildObservedPatch,
  topSpender,
} from './render';
import { computeObserved } from './observed';
import { rollup } from './rollup';
import type { RequestRow } from './db';
import type { DetectionResult } from '../detection/index';

function row(p: Partial<RequestRow>): RequestRow {
  return {
    modelId: 'claude-opus-4.6',
    providerId: 'anthropic',
    promptTokens: 900_000,
    completionTokens: 100_000,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    chargeMicroUsd: 5_000_000,
    latencyMs: 200,
    error: null,
    createdAt: '2026-07-10T00:00:00.000Z',
    ...p,
  };
}

const detection: DetectionResult = {
  installDir: '/repo',
  languages: ['node'],
  llmSdks: ['@anthropic-ai/sdk'],
  harness: 'anthropic-sdk',
  hasBitrouterConfig: false,
  agentConfigs: [],
};

const observed = computeObserved(
  rollup([
    row({}),
    row({ chargeMicroUsd: 5_000_000, createdAt: '2026-07-12T00:00:00.000Z' }),
  ]),
  { windowDays: 30 },
);

describe('renderOptimizerReport', () => {
  it('leads with observed dollars and a spend table', () => {
    const md = renderOptimizerReport(observed, detection, false);
    expect(md).toContain('# BitRouter Optimizer (observed)');
    expect(md).toContain('Observed spend');
    expect(md).toContain('anthropic/claude-opus-4.6');
    expect(md).toContain('bitrouter policy check');
    expect(md).not.toContain('bitrouter.optimized.yaml');
  });
});

describe('buildObservedPatch', () => {
  it('wraps the estimate under an `observed` key with perModel rows', () => {
    const patch = buildObservedPatch(observed) as {
      observed: { perModel: unknown[]; observedSpendUsd: number };
    };
    expect(patch.observed.perModel.length).toBe(1);
    expect(patch.observed.observedSpendUsd).toBeGreaterThan(0);
  });
});

describe('topSpender', () => {
  it('picks the biggest projected saving', () => {
    const top = topSpender(observed);
    expect(top?.modelId).toBe('claude-opus-4.6');
  });
});
