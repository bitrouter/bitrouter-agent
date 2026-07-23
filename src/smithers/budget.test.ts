import { describe, expect, it } from 'vitest';
import { CloudBudget } from './budget';

describe('CloudBudget', () => {
  it('refuses a new case when its conservative bound exceeds remaining budget', () => {
    const budget = new CloudBudget({
      maximumMicroUsd: 5_000_000,
      caseBoundMicroUsd: 1_000_000,
    });
    budget.observe([
      { requestId: 'r1', actualCloudDebitMicroUsd: 4_200_000 },
    ]);
    expect(() => budget.assertMayStartCase('next')).toThrow(
      'cloud budget admission denied for next',
    );
  });

  it('deduplicates cumulative exports and reports bounded overshoot', () => {
    const budget = new CloudBudget({
      maximumMicroUsd: 100,
      caseBoundMicroUsd: 20,
    });
    budget.observe([
      { requestId: 'r1', actualCloudDebitMicroUsd: 90 },
      { requestId: 'r1', actualCloudDebitMicroUsd: 90 },
    ]);
    expect(budget.spentMicroUsd).toBe(90);
    budget.observe([
      { requestId: 'r1', actualCloudDebitMicroUsd: 90 },
      { requestId: 'r2', actualCloudDebitMicroUsd: 25 },
    ]);
    expect(budget.snapshot()).toEqual({
      maximumMicroUsd: 100,
      caseBoundMicroUsd: 20,
      spentMicroUsd: 115,
      overshootMicroUsd: 15,
      requestCount: 2,
    });
    expect(() =>
      budget.observe([
        { requestId: 'r1', actualCloudDebitMicroUsd: 91 },
      ]),
    ).toThrow('cloud charge changed for request r1');
  });

  it('rejects unsafe limits and charge values', () => {
    expect(
      () => new CloudBudget({ maximumMicroUsd: -1, caseBoundMicroUsd: 1 }),
    ).toThrow('maximum cloud budget');
    const budget = new CloudBudget({
      maximumMicroUsd: 100,
      caseBoundMicroUsd: 10,
    });
    expect(() =>
      budget.observe([
        { requestId: '', actualCloudDebitMicroUsd: 1 },
      ]),
    ).toThrow('cloud charge request id');
    expect(() =>
      budget.observe([
        { requestId: 'r1', actualCloudDebitMicroUsd: 1.5 },
      ]),
    ).toThrow('cloud charge must be a non-negative safe integer');
  });
});
