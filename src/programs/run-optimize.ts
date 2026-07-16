import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { detectStack, type DetectionResult } from '../detection/index';
import { staticScan, type ScanResult } from '../analysis/scan';
import {
  gatherObserved,
  computeObserved,
  type GatherResult,
  type ObservedEstimate,
  type RoutineShareResolver,
} from '../telemetry/index';
import {
  buildObservedPatch,
  buildOptimizedYaml,
  renderOptimizerReport,
} from '../telemetry/render';
import {
  mergeAnalysis,
  writeOptimizedYamlArtifact,
  writeOptimizerReport,
} from '../artifacts';
import { pickAgentModel } from '../agent/provider';
import { resolveTarget } from '../agent/target';
import { createAnalysisSession } from '../agent/session';
import { createPriceLookupTool } from '../agent/tools/pricing';
import { createEmitOptimizedYamlTool } from '../agent/tools/emit-policy';
import {
  OPTIMIZE_SYSTEM_PROMPT,
  buildPolicyDiffPrompt,
} from '../agent/prompts';
import { redactSecrets } from '../secrets';
import { runAnalysis } from './run-analysis';
import type { RunConfig } from '../config';
import type { WizardUI } from '../ui';

export interface OptimizeResult {
  artifacts: string[];
  /** How the proposal was produced (or `cold` when there was no traffic). */
  mode: 'observed-llm' | 'observed-offline' | 'cold';
  observed?: ObservedEstimate;
}

/** Map each observed model back to the static scan's routine-share judgment. */
function routineShareResolver(scan: ScanResult): RoutineShareResolver {
  const byRegistry = new Map<string, number>();
  const byBare = new Map<string, number>();
  for (const u of scan.models) {
    if (u.registryId)
      byRegistry.set(u.registryId.toLowerCase(), u.routineShare);
    byBare.set(u.bareId.toLowerCase(), u.routineShare);
  }
  return (providerId, modelId, registryId) => {
    if (registryId && byRegistry.has(registryId.toLowerCase())) {
      return byRegistry.get(registryId.toLowerCase());
    }
    if (byBare.has(modelId.toLowerCase()))
      return byBare.get(modelId.toLowerCase());
    const key = `${providerId}/${modelId}`.toLowerCase();
    return byRegistry.get(key);
  };
}

async function readFileSafe(p: string): Promise<string | null> {
  try {
    return await readFile(p, 'utf8');
  } catch {
    return null;
  }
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

/** One-line headline for the observed estimate. */
export function observedHeadline(o: ObservedEstimate): string {
  const money = (n: number): string => `$${n.toFixed(2)}`;
  const pct = `${(o.blendedReductionPct * 100).toFixed(0)}%`;
  if (!o.monthlyReliable) {
    return `Observed ${money(o.observedSpendUsd)} over ${o.spanDays.toFixed(1)}d — ~${pct} of priced spend is reducible (too little span yet for a firm monthly $).`;
  }
  return `Observed ${money(o.observedSpendUsd)} over ${o.spanDays.toFixed(1)}d → projected ${money(o.monthlySavingUsd)}/mo saved (${pct} of priced spend) of ${money(o.monthlySpendUsd)}/mo.`;
}

async function llmOptimizedYaml(
  cfg: RunConfig,
  detection: DetectionResult,
  scan: ScanResult,
  observed: ObservedEstimate,
  currentYaml: string | null,
  ui: WizardUI,
): Promise<string | null> {
  const { target, rawModels, modelRef } = await pickAgentModel(cfg);
  let emitted: string | null = null;
  const session = await createAnalysisSession({
    installDir: cfg.installDir,
    target,
    rawModels,
    modelRef,
    systemPrompt: OPTIMIZE_SYSTEM_PROMPT,
    customTools: [
      createPriceLookupTool(),
      createEmitOptimizedYamlTool(cfg.outDir, (f) => {
        emitted = f;
      }),
    ],
  });
  session.subscribe((event) => {
    if (cfg.debug) process.stderr.write(`[pi] ${event.type}\n`);
  });
  // Redact any literal keys from the user's config before it leaves the machine.
  const safeYaml = currentYaml ? redactSecrets(currentYaml) : null;
  ui.step('Drafting a tightened policy…');
  await session.prompt(
    buildPolicyDiffPrompt(detection, scan, observed, safeYaml),
  );
  return emitted;
}

/**
 * Emit the observed (T1) artifacts: the analysis.json observed patch and the
 * optimizer report are always written deterministically; the optimized policy
 * comes from the LLM when allowed and consented, otherwise from the offline
 * builder. Never touches the user's own bitrouter.yaml.
 */
async function emitObserved(
  cfg: RunConfig,
  ui: WizardUI,
  detection: DetectionResult,
  scan: ScanResult,
  gather: GatherResult,
  allowLlm: boolean,
): Promise<OptimizeResult> {
  const observed = computeObserved(gather.rollup!, {
    windowDays: cfg.windowDays,
    routineShareFor: routineShareResolver(scan),
  });
  const artifacts: string[] = [];

  artifacts.push(await mergeAnalysis(cfg.outDir, buildObservedPatch(observed)));

  const currentYaml = await readFileSafe(
    path.join(cfg.installDir, 'bitrouter.yaml'),
  );
  artifacts.push(
    await writeOptimizerReport(
      cfg.outDir,
      renderOptimizerReport(observed, detection, currentYaml != null),
    ),
  );

  let mode: OptimizeResult['mode'] = 'observed-offline';
  let yamlFile: string | null = null;
  if (allowLlm && !cfg.offline) {
    const t = resolveTarget(cfg.target);
    const consented = await ui.confirm(
      `Send your current bitrouter.yaml (keys redacted) + an observed-usage summary to the model via BitRouter (${t.mode} → ${t.baseUrl}) to draft a tightened policy? [y/N] `,
    );
    if (consented) {
      try {
        yamlFile = await llmOptimizedYaml(
          cfg,
          detection,
          scan,
          observed,
          currentYaml,
          ui,
        );
        if (yamlFile) mode = 'observed-llm';
        else
          ui.warn('Model did not emit a policy — using the offline proposal.');
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        ui.warn(
          `LLM policy draft unavailable (${msg}) — using the offline proposal.`,
        );
      }
    } else {
      ui.warn('Declined — generating the policy proposal offline.');
    }
  }
  if (!yamlFile) {
    const res = await writeOptimizedYamlArtifact(
      cfg.outDir,
      buildOptimizedYaml(observed, currentYaml),
    );
    if (!res.ok) {
      throw new Error(
        `generated bitrouter.optimized.yaml failed validation: ${res.errors.join('; ')}`,
      );
    }
    yamlFile = res.file;
  }
  artifacts.push(yamlFile);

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
  const scan = await staticScan(cfg.installDir);
  const gather = await gatherObserved(cfg.installDir, {
    dbOverride: cfg.dbOverride,
    windowDays: cfg.windowDays,
    minRequests: cfg.minRequests,
  });

  if (gather.tier !== 'observed' || !gather.rollup) {
    ui.warn(`${coldMessage(gather, cfg)} Showing the cold-start rate card.`);
    // Audit + estimate only: `optimize` must never (re)generate the baseline
    // `bitrouter.yaml` — that is `init`'s job, and the user may already own one.
    const cold = await runAnalysis(cfg, ui, { yaml: false, audit: true });
    return { artifacts: cold.artifacts, mode: 'cold' };
  }

  ui.disclose(
    `Observed mode: read ${gather.rowCount} metered request(s) locally from ${gather.location.file} — nothing leaves your machine to compute the numbers.`,
  );
  return emitObserved(cfg, ui, detection, scan, gather, true);
}

/**
 * `init`'s silent upgrade: when a populated metering DB is present, additionally
 * emit the observed artifacts (offline — no second LLM run). Returns null when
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
  const scan = await staticScan(cfg.installDir);
  ui.step(
    `Found ${gather.rowCount} metered request(s) — upgrading to an observed estimate…`,
  );
  return emitObserved(cfg, ui, detection, scan, gather, false);
}
