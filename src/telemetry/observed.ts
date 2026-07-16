import {
  snapshot,
  priceOf,
  cheapestOpenAlternative,
  blendedRate,
  IN_W,
  OUT_W,
  type Rate,
} from '../pricing/index';
import {
  usd,
  spanDays,
  observedBlendedRate,
  billableTokens,
  type Rollup,
  type ModelRollup,
} from './rollup';

/**
 * Turns a metering rollup into an observed savings estimate — the T1 upgrade
 * of the cold-start rate card. Where cold-start guessed a routine share and
 * compared list prices, this weights everything by real spend and uses the
 * rate actually paid. All money math is host-side (never model-guessed).
 */

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

const norm = (s: string): string => s.toLowerCase().replace(/[._/-]/g, '');

/**
 * Resolve a metered (provider, model) to a registry snapshot id. Only two safe
 * matches: an exact `provider/model` key, or an exact normalized model-part
 * match (same model under a differently-named provider). No substring/prefix
 * fallback — it produced order-dependent false matches (`''` → first key,
 * `gpt-5` → `gpt-5.5`). An unmatched model still prices from observed spend.
 */
export function matchRegistryId(
  providerId: string,
  modelId: string,
): string | null {
  const exact = `${providerId}/${modelId}`;
  if (snapshot.models[exact]) return exact;
  const target = norm(modelId);
  if (target.length < 3) return null; // too short to disambiguate safely
  for (const id of Object.keys(snapshot.models)) {
    const modelPart = id.split('/').slice(1).join('/');
    if (norm(modelPart) === target) return id;
  }
  return null;
}

/** How to source each model's routine share (from the static scan, usually). */
export type RoutineShareResolver = (
  providerId: string,
  modelId: string,
  registryId: string | null,
) => number | undefined;

const DEFAULT_ROUTINE_SHARE = 0.3;

export interface ObservedPerModel {
  providerId: string;
  modelId: string;
  registryId: string | null;
  calls: number;
  errorRate: number;
  avgLatencyMs: number;
  tokens: number;
  spendUsd: number;
  /** $/Mtok actually paid (from real charge÷tokens), or list rate as fallback. */
  effectiveRate: number | null;
  listRate: Rate | null;
  routineShare: number;
  openAlt: string | null;
  altRate: Rate | null;
  /** Observed $ saved in the window from rerouting this model's routine share. */
  projectedSavingUsd: number;
  /** Fraction of THIS model's spend the reroute would save. */
  reductionPct: number;
}

export interface ObservedEstimate {
  weights: { input: number; output: number };
  windowDays: number;
  spanDays: number;
  totalCalls: number;
  errorRate: number;
  observedSpendUsd: number;
  projectedSavingUsd: number;
  monthlySpendUsd: number;
  monthlySavingUsd: number;
  /** False when <1 day of span makes the monthly extrapolation unreliable. */
  monthlyReliable: boolean;
  /** Spend-weighted reduction across the models we could price. */
  blendedReductionPct: number;
  /** Fraction of observed spend we could attach a rate to. */
  pricedShare: number;
  perModel: ObservedPerModel[];
  note: string;
}

function perModel(
  m: ModelRollup,
  alt: { id: string; entry: Rate } | null,
  routineShareFor: RoutineShareResolver,
): ObservedPerModel {
  const registryId = matchRegistryId(m.providerId, m.modelId);
  const list = registryId ? priceOf(registryId) : undefined;
  const listRate: Rate | null = list
    ? { input: list.input, output: list.output }
    : null;
  const observedRate = observedBlendedRate(m);
  const effectiveRate =
    observedRate ?? (listRate ? blendedRate(listRate) : null);

  const routineShare = clamp01(
    routineShareFor(m.providerId, m.modelId, registryId) ??
      DEFAULT_ROUTINE_SHARE,
  );
  const altBlended = alt ? blendedRate(alt.entry) : null;
  const reductionFactor =
    effectiveRate && altBlended != null && effectiveRate > 0
      ? clamp01(1 - altBlended / effectiveRate)
      : 0;

  const spendUsd = usd(m.chargeMicroUsd);
  const projectedSavingUsd = spendUsd * routineShare * reductionFactor;
  return {
    providerId: m.providerId,
    modelId: m.modelId,
    registryId,
    calls: m.calls,
    errorRate: m.calls > 0 ? m.errors / m.calls : 0,
    avgLatencyMs: m.calls > 0 ? m.latencyMsTotal / m.calls : 0,
    tokens: billableTokens(m),
    spendUsd,
    effectiveRate,
    listRate,
    routineShare,
    openAlt: alt?.id ?? null,
    altRate: alt ? alt.entry : null,
    projectedSavingUsd,
    reductionPct: routineShare * reductionFactor,
  };
}

export function computeObserved(
  roll: Rollup,
  opts: { windowDays: number; routineShareFor?: RoutineShareResolver },
): ObservedEstimate {
  const altRaw = cheapestOpenAlternative();
  const alt = altRaw
    ? {
        id: altRaw.id,
        entry: { input: altRaw.entry.input, output: altRaw.entry.output },
      }
    : null;
  const resolver = opts.routineShareFor ?? (() => undefined);

  const models = roll.perModel.map((m) => perModel(m, alt, resolver));

  const observedSpendUsd = usd(roll.totalChargeMicroUsd);
  const projectedSavingUsd = models.reduce(
    (s, p) => s + p.projectedSavingUsd,
    0,
  );
  const pricedSpend = models
    .filter((p) => p.effectiveRate != null)
    .reduce((s, p) => s + p.spendUsd, 0);
  const blendedReductionPct =
    pricedSpend > 0 ? projectedSavingUsd / pricedSpend : 0;
  const pricedShare = observedSpendUsd > 0 ? pricedSpend / observedSpendUsd : 0;

  const span = spanDays(roll);
  const basisDays = span >= 1 ? span : 1;
  const scale = 30 / basisDays;

  return {
    weights: { input: IN_W, output: OUT_W },
    windowDays: opts.windowDays,
    spanDays: span,
    totalCalls: roll.totalCalls,
    errorRate: roll.totalCalls > 0 ? roll.totalErrors / roll.totalCalls : 0,
    observedSpendUsd,
    projectedSavingUsd,
    monthlySpendUsd: observedSpendUsd * scale,
    monthlySavingUsd: projectedSavingUsd * scale,
    monthlyReliable: span >= 1,
    blendedReductionPct,
    pricedShare,
    perModel: models,
    note:
      span >= 1
        ? `Observed over ${span.toFixed(1)} day(s) of metered traffic; monthly figures extrapolate that span to 30 days. Reduction is spend-weighted across priced models (coverage ${(pricedShare * 100).toFixed(0)}% of spend).`
        : `Observed over <1 day of metered traffic — monthly figures are a rough extrapolation. Reduction is spend-weighted across priced models (coverage ${(pricedShare * 100).toFixed(0)}% of spend).`,
  };
}
