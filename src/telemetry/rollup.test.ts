import { describe, it, expect } from 'vitest';
import {
  rollup,
  billableTokens,
  observedBlendedRate,
  usd,
  spanDays,
} from './rollup';
import type { RequestRow } from './db';

function row(p: Partial<RequestRow>): RequestRow {
  return {
    modelId: 'claude-opus-4.6',
    providerId: 'anthropic',
    promptTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    chargeMicroUsd: 0,
    latencyMs: 0,
    error: null,
    createdAt: '2026-07-10T00:00:00.000Z',
    ...p,
  };
}

describe('rollup', () => {
  it('groups by (provider, model) and sums tokens/charge/errors', () => {
    const r = rollup([
      row({ promptTokens: 100, completionTokens: 10, chargeMicroUsd: 500 }),
      row({ promptTokens: 200, completionTokens: 20, chargeMicroUsd: 700 }),
      row({
        providerId: 'deepseek',
        modelId: 'deepseek-v4-flash',
        promptTokens: 50,
        chargeMicroUsd: 5,
        error: 'boom',
      }),
    ]);
    expect(r.perModel).toHaveLength(2);
    expect(r.totalCalls).toBe(3);
    expect(r.totalErrors).toBe(1);
    expect(r.totalChargeMicroUsd).toBe(1205);

    const anthropic = r.perModel.find((m) => m.providerId === 'anthropic')!;
    expect(anthropic.calls).toBe(2);
    expect(anthropic.promptTokens).toBe(300);
    expect(anthropic.completionTokens).toBe(30);
    expect(anthropic.chargeMicroUsd).toBe(1200);
    expect(anthropic.errors).toBe(0);
  });

  it('sorts perModel by charge descending', () => {
    const r = rollup([
      row({ providerId: 'a', modelId: 'cheap', chargeMicroUsd: 1 }),
      row({ providerId: 'b', modelId: 'pricey', chargeMicroUsd: 999 }),
    ]);
    expect(r.perModel[0].modelId).toBe('pricey');
  });

  it('tracks the first and last seen timestamps', () => {
    const r = rollup([
      row({ createdAt: '2026-07-10T00:00:00.000Z' }),
      row({ createdAt: '2026-07-08T00:00:00.000Z' }),
      row({ createdAt: '2026-07-12T00:00:00.000Z' }),
    ]);
    expect(r.firstSeen).toBe('2026-07-08T00:00:00.000Z');
    expect(r.lastSeen).toBe('2026-07-12T00:00:00.000Z');
    expect(spanDays(r)).toBeCloseTo(4, 5);
  });

  it('empty input yields zero totals and null span', () => {
    const r = rollup([]);
    expect(r.totalCalls).toBe(0);
    expect(r.firstSeen).toBeNull();
    expect(spanDays(r)).toBe(0);
  });
});

describe('rate helpers', () => {
  it('usd converts micro-USD', () => {
    expect(usd(1_500_000)).toBe(1.5);
  });

  it('observedBlendedRate is charge(micro-USD) per token == USD/Mtok', () => {
    const m = rollup([
      row({
        promptTokens: 900_000,
        completionTokens: 100_000,
        chargeMicroUsd: 1_000_000,
      }),
    ]).perModel[0];
    expect(billableTokens(m)).toBe(1_000_000);
    // $1.00 over 1 Mtok => $1.00 / Mtok
    expect(observedBlendedRate(m)).toBeCloseTo(1.0, 6);
  });

  it('observedBlendedRate is null with no billable tokens', () => {
    const m = rollup([row({ chargeMicroUsd: 10 })]).perModel[0];
    expect(observedBlendedRate(m)).toBeNull();
  });

  it('excludes reasoning tokens (they are a subset of completion)', () => {
    const m = rollup([
      row({
        promptTokens: 500_000,
        completionTokens: 500_000,
        reasoningTokens: 400_000, // must NOT be added again
        chargeMicroUsd: 1_000_000,
      }),
    ]).perModel[0];
    expect(billableTokens(m)).toBe(1_000_000);
    expect(observedBlendedRate(m)).toBeCloseTo(1.0, 6); // not 0.714
  });

  it('observedBlendedRate is null when charge is 0 (unpriced, not free)', () => {
    const m = rollup([
      row({ promptTokens: 1000, completionTokens: 1000, chargeMicroUsd: 0 }),
    ]).perModel[0];
    expect(observedBlendedRate(m)).toBeNull();
  });
});
