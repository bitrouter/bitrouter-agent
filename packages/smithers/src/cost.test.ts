import { describe, expect, it } from 'vitest';
import {
  economyReconciliationPriceOverrides,
  parseMeteringUsage,
  pendingEconomyRequestIds,
  selectCostWeightedExplorationTarget,
  strongUsagePriceOverride,
  summarizeUsage,
  type SmithersCostPolicy,
} from './cost';

export const costPolicy = {
  strong: {
    route: 'openai-codex:gpt-5.6-sol',
    providerId: 'openai-codex',
    modelId: 'gpt-5.6-sol',
    rates: {
      uncachedInput: 5,
      cacheRead: 0.5,
      cacheWrite: 5,
      output: 30,
    },
  },
  economy: {
    route: 'bitrouter:moonshotai/kimi-k2.7-code',
    providerId: 'bitrouter',
    modelId: 'moonshotai/kimi-k2.7-code',
    reconciliationRates: {
      ambient: {
        uncachedInput: 0.84,
        cacheRead: 0.168,
        cacheWrite: 0.84,
        output: 3.99,
      },
      bitrouter: {
        uncachedInput: 0.7125,
        cacheRead: 0.1425,
        cacheWrite: 0.7125,
        output: 3,
      },
    },
  },
} satisfies SmithersCostPolicy;

export function strongUsage(
  requestId: string,
  tokens: {
    uncachedInput?: number;
    cacheRead?: number;
    cacheWrite?: number;
    output?: number;
    reasoning?: number;
  } = {},
): Record<string, unknown> {
  const uncached = tokens.uncachedInput ?? 100;
  const cacheRead = tokens.cacheRead ?? 20;
  const cacheWrite = tokens.cacheWrite ?? 0;
  const output = tokens.output ?? 10;
  const reasoning = tokens.reasoning ?? 5;
  return {
    request_id: requestId,
    provider_id: costPolicy.strong.providerId,
    model_id: costPolicy.strong.modelId,
    prompt_tokens: uncached + cacheRead + cacheWrite,
    completion_tokens: output + reasoning,
    uncached_input_tokens: uncached,
    cache_read_tokens: cacheRead,
    cache_write_tokens: cacheWrite,
    output_tokens: output,
    reasoning_tokens: reasoning,
    usage_origin: 'provider_reported',
    raw_usage: {
      input_tokens: uncached + cacheRead + cacheWrite,
      output_tokens: output + reasoning,
    },
    final_charge_micro_usd: 123,
    charge_status: 'computed',
    reconciliation_status: 'not_applicable',
    status: 'succeeded',
  };
}

export function economyUsage(
  requestId: string,
  charge = 80,
): Record<string, unknown> {
  const usage = {
    uncached_input_tokens: 100,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    output_tokens: 10,
    reasoning_tokens: 0,
  };
  const receipt = {
    request_id: requestId,
    state: 'computed',
    provider_id: costPolicy.economy.providerId,
    model_id: costPolicy.economy.modelId,
    usage,
    final_charge_micro_usd: charge,
  };
  return {
    request_id: requestId,
    provider_id: costPolicy.economy.providerId,
    model_id: costPolicy.economy.modelId,
    prompt_tokens: 100,
    completion_tokens: 10,
    ...usage,
    usage_origin: 'authoritative_receipt',
    raw_usage: receipt,
    final_charge_micro_usd: charge,
    charge_status: 'computed',
    reconciliation_status: 'computed',
    reconciliation_attempts: 1,
    authoritative_receipt: receipt,
    status: 'succeeded',
  };
}

function jsonl(rows: Record<string, unknown>[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
}

describe('provider-aware Smithers cost', () => {
  it('serializes the frozen strong normalization price for auditable usage export', () => {
    expect(strongUsagePriceOverride(costPolicy)).toBe(
      'openai-codex:gpt-5.6-sol=5,0.5,5,30',
    );
  });

  it('freezes the Cloud receipt validation price without treating it as cash evidence', () => {
    expect(economyReconciliationPriceOverrides(costPolicy)).toEqual([
      'ambient:moonshotai/kimi-k2.7-code=0.84,0.168,0.84,3.99',
      'bitrouter:moonshotai/kimi-k2.7-code=0.7125,0.1425,0.7125,3',
    ]);
  });

  it('selects pending Cloud ids before authoritative buckets replace inconsistent provider usage', () => {
    const pending = economyUsage('pending-request');
    pending.reconciliation_status = 'pending';
    pending.uncached_input_tokens = 0;
    pending.reasoning_tokens = 64;
    expect(pendingEconomyRequestIds(jsonl([pending]), costPolicy)).toEqual([
      'pending-request',
    ]);
  });

  it('normalizes subscription tokens and uses authoritative economy settlement', () => {
    const summary = summarizeUsage(
      parseMeteringUsage(
        jsonl([strongUsage('strong-request'), economyUsage('economy-request')]),
      ),
      costPolicy,
    );

    expect(summary.normalizedCostMicroUsd).toBe(1_040);
    expect(summary.actualCloudDebitMicroUsd).toBe(80);
    expect(summary.tokens).toEqual({
      uncachedInput: 200,
      cacheRead: 20,
      cacheWrite: 0,
      output: 20,
      reasoning: 5,
    });
    expect(summary.byProvider['openai-codex']).toMatchObject({
      requests: 1,
      normalizedCostMicroUsd: 960,
      actualCloudDebitMicroUsd: 0,
    });
    expect(summary.cloudCharges).toEqual([
      { requestId: 'economy-request', actualCloudDebitMicroUsd: 80 },
    ]);
  });

  it('accepts a frozen Cloud settlement provider behind the exact bitrouter route', () => {
    const ambient = economyUsage('ambient-request', 80);
    ambient.provider_id = 'ambient';
    (ambient.authoritative_receipt as Record<string, unknown>).provider_id =
      'ambient';
    expect(
      summarizeUsage(parseMeteringUsage(jsonl([ambient])), costPolicy),
    ).toMatchObject({
      normalizedCostMicroUsd: 80,
      actualCloudDebitMicroUsd: 80,
      byProvider: { ambient: { requests: 1 } },
    });
  });

  it('rejects inconsistent or non-authoritative Cloud evidence', () => {
    const mismatch = economyUsage('economy-request');
    (mismatch.authoritative_receipt as Record<string, unknown>)[
      'final_charge_micro_usd'
    ] = 79;
    expect(() =>
      summarizeUsage(parseMeteringUsage(jsonl([mismatch])), costPolicy),
    ).toThrow('authoritative receipt does not match exported usage');

    const pending = economyUsage('pending-request');
    pending.reconciliation_status = 'pending';
    expect(() =>
      summarizeUsage(parseMeteringUsage(jsonl([pending])), costPolicy),
    ).toThrow('requires computed authoritative reconciliation');

    const wrongProvider = strongUsage('wrong-provider');
    wrongProvider.provider_id = 'openai';
    expect(() =>
      summarizeUsage(parseMeteringUsage(jsonl([wrongProvider])), costPolicy),
    ).toThrow('unexpected provider/model openai/gpt-5.6-sol');
  });

  it('supports explicitly non-Cloud economy fixtures without inventing wallet debit', () => {
    const localPolicy: SmithersCostPolicy = {
      ...costPolicy,
      economy: { ...costPolicy.economy, authoritativeCloud: false },
    };
    const local = strongUsage('local-economy');
    local.provider_id = localPolicy.economy.providerId;
    local.model_id = localPolicy.economy.modelId;
    local.final_charge_micro_usd = 80;
    const summary = summarizeUsage(
      parseMeteringUsage(jsonl([local])),
      localPolicy,
    );
    expect(summary.normalizedCostMicroUsd).toBe(80);
    expect(summary.actualCloudDebitMicroUsd).toBe(0);
    expect(summary.cloudCharges).toEqual([]);
  });

  it('selects the eligible midstream key with greatest normalized spend', () => {
    const decisions = [
      {
        request_id: 'cheap',
        request_key: 'z',
        workflow_state: 'tool_followup',
        request_qualified: true,
        pinned: false,
        static_tier: 'strong',
        selected_tier: 'strong',
      },
      {
        request_id: 'costly',
        request_key: 'a',
        workflow_state: 'tool_followup',
        request_qualified: true,
        pinned: false,
        static_tier: 'strong',
        selected_tier: 'strong',
      },
      {
        request_id: 'opening',
        request_key: 'opening',
        workflow_state: 'opening',
        request_qualified: true,
        pinned: false,
        static_tier: 'strong',
        selected_tier: 'strong',
      },
    ];
    const usage = [
      strongUsage('cheap', { output: 1, reasoning: 0 }),
      strongUsage('costly', { output: 100, reasoning: 0 }),
      strongUsage('opening', { output: 1_000, reasoning: 0 }),
    ];

    expect(
      selectCostWeightedExplorationTarget(
        jsonl(decisions),
        jsonl(usage),
        costPolicy,
      ),
    ).toEqual({ requestKey: 'a', normalizedSpendMicroUsd: 3_510 });
  });

  it('fails closed when an eligible policy decision has no usage join', () => {
    expect(() =>
      selectCostWeightedExplorationTarget(
        jsonl([
          {
            request_id: 'missing',
            request_key: 'key',
            workflow_state: 'tool_followup',
            request_qualified: true,
            pinned: false,
          },
        ]),
        jsonl([strongUsage('other')]),
        costPolicy,
      ),
    ).toThrow('eligible decision missing metering usage: missing');
  });
});
