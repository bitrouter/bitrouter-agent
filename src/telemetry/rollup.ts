import type { RequestRow } from './db';

/**
 * Deterministic aggregation of metering rows. No pricing or policy judgment
 * here — just sums grouped by (provider, model), plus the observed time span.
 */

export interface ModelRollup {
  providerId: string;
  modelId: string;
  calls: number;
  errors: number;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  chargeMicroUsd: number;
  latencyMsTotal: number;
}

export interface Rollup {
  totalCalls: number;
  totalErrors: number;
  totalChargeMicroUsd: number;
  firstSeen: string | null;
  lastSeen: string | null;
  /** Grouped models, sorted by charge descending (biggest spenders first). */
  perModel: ModelRollup[];
}

/**
 * Tokens the daemon actually charges for: prompt + completion. Reasoning tokens
 * are a SUBSET of completion (per the BitRouter SDK), so they must not be added
 * again — doing so would inflate the denominator and understate the paid rate.
 */
export function billableTokens(m: ModelRollup): number {
  return m.promptTokens + m.completionTokens;
}

/**
 * Observed $/Mtok actually paid for a model. Returns null when tokens are
 * unknown OR when the charge is 0 — the daemon writes charge 0 when pricing is
 * missing, which is not a real "$0/Mtok" rate; callers fall back to the list
 * rate instead of treating it as free.
 */
export function observedBlendedRate(m: ModelRollup): number | null {
  const tok = billableTokens(m);
  if (tok <= 0 || m.chargeMicroUsd <= 0) return null;
  return m.chargeMicroUsd / tok; // (micro-USD / token) == USD / Mtok
}

export function usd(microUsd: number): number {
  return microUsd / 1_000_000;
}

/** Group key for (provider, model); newline can't appear in either id. */
function key(providerId: string, modelId: string): string {
  return `${providerId}\n${modelId}`;
}

export function rollup(rows: RequestRow[]): Rollup {
  const byKey = new Map<string, ModelRollup>();
  let firstSeen: string | null = null;
  let lastSeen: string | null = null;

  for (const r of rows) {
    const k = key(r.providerId, r.modelId);
    let m = byKey.get(k);
    if (!m) {
      m = {
        providerId: r.providerId,
        modelId: r.modelId,
        calls: 0,
        errors: 0,
        promptTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        chargeMicroUsd: 0,
        latencyMsTotal: 0,
      };
      byKey.set(k, m);
    }
    m.calls += 1;
    if (r.error) m.errors += 1;
    m.promptTokens += r.promptTokens;
    m.completionTokens += r.completionTokens;
    m.reasoningTokens += r.reasoningTokens;
    m.cacheReadTokens += r.cacheReadTokens;
    m.cacheWriteTokens += r.cacheWriteTokens;
    m.chargeMicroUsd += r.chargeMicroUsd;
    m.latencyMsTotal += r.latencyMs;
    if (r.createdAt) {
      if (firstSeen === null || r.createdAt < firstSeen)
        firstSeen = r.createdAt;
      if (lastSeen === null || r.createdAt > lastSeen) lastSeen = r.createdAt;
    }
  }

  const perModel = [...byKey.values()].sort(
    (a, b) => b.chargeMicroUsd - a.chargeMicroUsd,
  );
  return {
    totalCalls: perModel.reduce((s, m) => s + m.calls, 0),
    totalErrors: perModel.reduce((s, m) => s + m.errors, 0),
    totalChargeMicroUsd: perModel.reduce((s, m) => s + m.chargeMicroUsd, 0),
    firstSeen,
    lastSeen,
    perModel,
  };
}

/** Whole-day span between the first and last observed request (>= 0). */
export function spanDays(r: Rollup): number {
  if (!r.firstSeen || !r.lastSeen) return 0;
  const a = Date.parse(r.firstSeen);
  const b = Date.parse(r.lastSeen);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return (b - a) / 86_400_000;
}
