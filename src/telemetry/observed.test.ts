import { describe, it, expect } from 'vitest';
import { computeObserved, matchRegistryId } from './observed';
import { rollup } from './rollup';
import type { RequestRow } from './db';

function row(p: Partial<RequestRow>): RequestRow {
  return {
    modelId: 'claude-opus-4.6',
    providerId: 'anthropic',
    promptTokens: 900_000,
    completionTokens: 100_000,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    chargeMicroUsd: 1_000_000,
    latencyMs: 100,
    error: null,
    createdAt: '2026-07-10T00:00:00.000Z',
    ...p,
  };
}

describe('matchRegistryId', () => {
  it('matches a real registry id exactly', () => {
    expect(matchRegistryId('anthropic', 'claude-opus-4.6')).toBe(
      'anthropic/claude-opus-4.6',
    );
  });
  it('returns null for a nonexistent model', () => {
    expect(matchRegistryId('acme', 'totally-made-up-9000')).toBeNull();
  });

  it('does not substring-match a different model, an empty id, or a tiny id', () => {
    expect(matchRegistryId('anthropic', 'claude')).toBeNull(); // was a false substring hit
    expect(matchRegistryId('x', '')).toBeNull();
    expect(matchRegistryId('x', 'gp')).toBeNull(); // too short to disambiguate
  });
});

describe('computeObserved', () => {
  it('reports observed spend and call totals exactly', () => {
    const roll = rollup([
      row({ chargeMicroUsd: 1_000_000 }),
      row({ chargeMicroUsd: 500_000, createdAt: '2026-07-11T00:00:00.000Z' }),
    ]);
    const o = computeObserved(roll, { windowDays: 30 });
    expect(o.totalCalls).toBe(2);
    expect(o.observedSpendUsd).toBeCloseTo(1.5, 6);
  });

  it('extrapolates monthly figures from the observed span', () => {
    // Two rows two days apart => span 2 => scale 15x to 30 days.
    const roll = rollup([
      row({ chargeMicroUsd: 1_000_000, createdAt: '2026-07-10T00:00:00.000Z' }),
      row({ chargeMicroUsd: 1_000_000, createdAt: '2026-07-12T00:00:00.000Z' }),
    ]);
    const o = computeObserved(roll, { windowDays: 30 });
    expect(o.spanDays).toBeCloseTo(2, 5);
    expect(o.monthlySpendUsd).toBeCloseTo(o.observedSpendUsd * 15, 5);
  });

  it('passes the routine share through the resolver and bounds savings', () => {
    const roll = rollup([row({})]);
    const o = computeObserved(roll, {
      windowDays: 30,
      routineShareFor: () => 0.5,
    });
    const m = o.perModel[0];
    expect(m.routineShare).toBe(0.5);
    // saving can never exceed routineShare of spend (reductionFactor <= 1)
    expect(m.projectedSavingUsd).toBeLessThanOrEqual(m.spendUsd * 0.5 + 1e-9);
    expect(o.blendedReductionPct).toBeGreaterThanOrEqual(0);
    expect(o.blendedReductionPct).toBeLessThanOrEqual(1);
  });

  it('flags monthly figures unreliable when span < 1 day', () => {
    const sameDay = rollup([row({}), row({})]); // identical default timestamps
    expect(computeObserved(sameDay, { windowDays: 30 }).monthlyReliable).toBe(
      false,
    );
    const multiDay = rollup([
      row({}), // default createdAt 2026-07-10
      row({ createdAt: '2026-07-13T00:00:00.000Z' }),
    ]);
    expect(computeObserved(multiDay, { windowDays: 30 }).monthlyReliable).toBe(
      true,
    );
  });

  it('more routine share never reduces projected saving (monotonic)', () => {
    const roll = rollup([row({})]);
    const low = computeObserved(roll, {
      windowDays: 30,
      routineShareFor: () => 0.2,
    });
    const high = computeObserved(roll, {
      windowDays: 30,
      routineShareFor: () => 0.8,
    });
    expect(high.projectedSavingUsd).toBeGreaterThanOrEqual(
      low.projectedSavingUsd,
    );
  });

  it('falls back to the list rate when the daemon charged 0 (unpriced, not free)', () => {
    // charge 0 with tokens > 0 = daemon had no price; must use the registry
    // list rate, not report $0/Mtok.
    const roll = rollup([row({ chargeMicroUsd: 0 })]);
    const o = computeObserved(roll, {
      windowDays: 30,
      routineShareFor: () => 0.5,
    });
    const m = o.perModel[0];
    expect(m.listRate).not.toBeNull();
    expect(m.effectiveRate).not.toBe(0);
    expect(m.effectiveRate ?? 0).toBeGreaterThan(0);
  });

  it('computes priced coverage (unpriced spend lowers it)', () => {
    const roll = rollup([
      row({ chargeMicroUsd: 1_000_000 }), // priced (real registry id)
      row({
        providerId: 'acme',
        modelId: 'made-up-model',
        promptTokens: 0,
        completionTokens: 0,
        chargeMicroUsd: 1_000_000,
      }), // unpriceable: no registry match, no tokens
    ]);
    const o = computeObserved(roll, { windowDays: 30 });
    expect(o.pricedShare).toBeGreaterThan(0);
    expect(o.pricedShare).toBeLessThan(1);
  });
});
