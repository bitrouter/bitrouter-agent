import { describe, it, expect } from 'vitest';
import {
  blendedRate,
  blendedReductionPct,
  cheapestOpenAlternative,
  computeEstimate,
  priceOf,
  type RegistrySnapshot,
} from './index';

const FIX: RegistrySnapshot = {
  models: {
    'openai/gpt-5.4': {
      input: 2.5,
      output: 15,
      provider: 'openai',
      openWeights: false,
    },
    'x/open-cheap': {
      input: 0.1,
      output: 0.2,
      provider: 'p',
      openWeights: true,
    },
    'x/open-pricey': { input: 1, output: 2, provider: 'q', openWeights: true },
  },
};

describe('blendedRate', () => {
  it('weights input 0.75 / output 0.25', () => {
    expect(blendedRate({ input: 2.5, output: 15 })).toBeCloseTo(5.625, 6);
  });
});

describe('cheapestOpenAlternative', () => {
  it('picks the lowest-blended open-weight model', () => {
    expect(cheapestOpenAlternative(FIX)?.id).toBe('x/open-cheap');
  });
});

describe('blendedReductionPct', () => {
  it('= routineShare * (1 - alt/current), clamped', () => {
    // cur=5.625, alt=0.125 → 0.6 * (1 - 0.125/5.625) ≈ 0.5867
    expect(
      blendedReductionPct(
        { input: 2.5, output: 15 },
        { input: 0.1, output: 0.2 },
        0.6,
      ),
    ).toBeCloseTo(0.58667, 4);
  });

  it('clamps routineShare > 1 and never goes negative', () => {
    expect(
      blendedReductionPct(
        { input: 2.5, output: 15 },
        { input: 0.1, output: 0.2 },
        5,
      ),
    ).toBeCloseTo(0.97778, 4);
    // alt pricier than current → no savings, clamped to 0
    expect(
      blendedReductionPct(
        { input: 0.1, output: 0.2 },
        { input: 2.5, output: 15 },
        0.6,
      ),
    ).toBe(0);
  });
});

describe('computeEstimate', () => {
  it('builds a per-model rate card and an overall reduction', () => {
    const est = computeEstimate(
      [{ id: 'openai/gpt-5.4', routineShare: 0.6 }],
      FIX,
    );
    expect(est.perModel).toHaveLength(1);
    expect(est.perModel[0].openAlt).toBe('x/open-cheap');
    expect(est.perModel[0].reductionPct).toBeCloseTo(0.58667, 4);
    expect(est.blendedReductionPct).toBeCloseTo(0.58667, 4);
    expect(est.weights).toEqual({ input: 0.75, output: 0.25 });
  });

  it('handles an unknown model id with a zero contribution', () => {
    const est = computeEstimate(
      [{ id: 'nope/unknown', routineShare: 0.9 }],
      FIX,
    );
    expect(est.perModel[0].currentRate).toBeNull();
    expect(est.perModel[0].reductionPct).toBe(0);
    expect(est.blendedReductionPct).toBe(0);
  });
});

describe('bundled snapshot', () => {
  it('has real frontier + open-weight models priced', () => {
    // Sanity: the generated snapshot is present and non-trivial.
    const alt = cheapestOpenAlternative();
    expect(alt).toBeDefined();
    expect(alt?.entry.openWeights).toBe(true);
    // At least one well-known frontier id should be priced.
    expect(
      priceOf('openai/gpt-5.4') ?? priceOf('anthropic/claude-opus-4.6'),
    ).toBeDefined();
  });
});
