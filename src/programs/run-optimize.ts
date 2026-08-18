import { existsSync } from 'node:fs';
import path from 'node:path';
import { detectStack, type DetectionResult } from '../detection/index';
import {
  gatherObserved,
  computeObserved,
  type GatherResult,
  type ObservedEstimate,
} from '../telemetry/index';
import { buildObservedPatch, renderOptimizerReport } from '../telemetry/render';
import { mergeAnalysis, writeOptimizerReport } from '../artifacts';
import { runAnalysis } from './run-analysis';
import type { RunConfig } from '../config';
import type { WizardUI } from '../ui';

export interface OptimizeResult {
  artifacts: string[];
  /** How the report was produced (or `cold` when there was no traffic). */
  mode: 'observed-offline' | 'cold';
  observed?: ObservedEstimate;
}

function coldMessage(gather: GatherResult, cfg: RunConfig): string {
  const loc = gather.location;
  switch (gather.reason) {
    case 'non-sqlite-db':
      return `Metering DB is ${loc.raw} (not sqlite) — observed mode reads a local sqlite bitrouter.db.`;
    case 'no-db-file':
      return `No metering DB found at ${loc.file} — adopt BitRouter and generate some traffic first.`;
    case 'sqlite-unavailable':
      return 'Reading the metering DB needs Node ≥24 (or `node --experimental-sqlite`).';
    case 'db-unreadable':
      return `Metering DB at ${loc.file} could not be read (corrupt, locked, or an unexpected schema).`;
    case 'insufficient-traffic':
      return `Only ${gather.rowCount} metered request(s) in the last ${cfg.windowDays}d (need ${cfg.minRequests}); re-run once more traffic accrues.`;
    default:
      return 'No observed traffic available.';
  }
}

/**
 * One-line headline for the observed estimate — measured spend only. No
 * projected saving: that number was a guessed routine share multiplied by real
 * dollars, and there is nothing to replace it with until the router has
 * actually routed something.
 */
export function observedHeadline(o: ObservedEstimate): string {
  const money = (n: number): string => `$${n.toFixed(2)}`;
  const models = `${o.perModel.length} model(s)`;
  if (!o.monthlyReliable) {
    return `Observed ${money(o.observedSpendUsd)} across ${o.totalCalls} request(s) over ${o.spanDays.toFixed(1)}d, ${models} (too little span yet for a monthly $).`;
  }
  return `Observed ${money(o.observedSpendUsd)} across ${o.totalCalls} request(s) over ${o.spanDays.toFixed(1)}d → ${money(o.monthlySpendUsd)}/mo at this rate, ${models}.`;
}

/**
 * Emit the observed (T1) artifacts: the analysis.json observed patch and the
 * optimizer report, both written deterministically into `outDir`. No routing
 * config is produced — the user's `bitrouter.yaml` and `policy-lock.yaml` are
 * only read, never written.
 */
async function emitObserved(
  cfg: RunConfig,
  detection: DetectionResult,
  gather: GatherResult,
): Promise<OptimizeResult> {
  const observed = computeObserved(gather.rollup!, {
    windowDays: cfg.windowDays,
  });
  const artifacts: string[] = [];

  artifacts.push(await mergeAnalysis(cfg.outDir, buildObservedPatch(observed)));

  const hasConfig = existsSync(path.join(cfg.installDir, 'bitrouter.yaml'));
  artifacts.push(
    await writeOptimizerReport(
      cfg.outDir,
      renderOptimizerReport(observed, detection, hasConfig),
    ),
  );

  const mode: OptimizeResult['mode'] = 'observed-offline';

  return { artifacts: [...new Set(artifacts)], mode, observed };
}

/**
 * The `optimize` command: read observed traffic and emit the tightened policy.
 * Degrades to the cold-start rate card (with a clear reason) when there is not
 * enough metered traffic yet.
 */
export async function runOptimize(
  cfg: RunConfig,
  ui: WizardUI,
): Promise<OptimizeResult> {
  const detection = await detectStack(cfg.installDir);
  const gather = await gatherObserved(cfg.installDir, {
    dbOverride: cfg.dbOverride,
    windowDays: cfg.windowDays,
    minRequests: cfg.minRequests,
  });

  if (gather.tier !== 'observed' || !gather.rollup) {
    ui.warn(`${coldMessage(gather, cfg)} Showing the cold-start rate card.`);
    // Audit + estimate only — there is no config-emitting path to fall into.
    const cold = await runAnalysis(cfg, ui, { audit: true });
    return { artifacts: cold.artifacts, mode: 'cold' };
  }

  ui.disclose(
    `Observed mode: read ${gather.rowCount} metered request(s) locally from ${gather.location.file} — nothing leaves your machine to compute the numbers.`,
  );
  return emitObserved(cfg, detection, gather);
}

/**
 * `init`'s silent upgrade: when a populated metering DB is present, additionally
 * emit the observed artifacts. Returns null when
 * there is no observed traffic, so `init` stays a pure cold-start otherwise.
 */
export async function maybeObservedUpgrade(
  cfg: RunConfig,
  ui: WizardUI,
): Promise<OptimizeResult | null> {
  const gather = await gatherObserved(cfg.installDir, {
    dbOverride: cfg.dbOverride,
    windowDays: cfg.windowDays,
    minRequests: cfg.minRequests,
  });
  if (gather.tier !== 'observed' || !gather.rollup) return null;

  const detection = await detectStack(cfg.installDir);
  ui.step(
    `Found ${gather.rowCount} metered request(s) — upgrading to an observed estimate…`,
  );
  return emitObserved(cfg, detection, gather);
}
