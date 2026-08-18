import { describe, it, expect } from 'vitest';
import {
  blendedRate,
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

describe('computeEstimate (spend surface, no headline percentage)', () => {
  it('reports list rates and the open alternative, and nothing derived from a guess', () => {
    const est = computeEstimate([{ id: 'openai/gpt-5.4' }], FIX);
    expect(est.perModel).toHaveLength(1);
    expect(est.perModel[0].currentRate).toEqual({ input: 2.5, output: 15 });
    expect(est.perModel[0].priced).toBe(true);
    expect(est.perModel[0].openAlt).toBe('x/open-cheap');
    expect(est.pricedCount).toBe(1);
    expect(est.weights).toEqual({ input: 0.75, output: 0.25 });
    // No reduction/routine fields survive anywhere in the payload.
    expect(JSON.stringify(est)).not.toMatch(/reduction|routine/i);
  });

  it('marks an unknown model UNPRICED — never a zero', () => {
    const est = computeEstimate([{ id: 'nope/unknown' }], FIX);
    expect(est.perModel[0].currentRate).toBeNull();
    expect(est.perModel[0].priced).toBe(false);
    expect(est.pricedCount).toBe(0);
  });

  it('carries the uncached-list-price caveat', () => {
    const est = computeEstimate([{ id: 'openai/gpt-5.4' }], FIX);
    expect(est.note).toMatch(/[Uu]ncached list prices/);
    expect(est.note).toMatch(/cache-heavy/);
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
