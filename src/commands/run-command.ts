import type { Arguments } from 'yargs';
import { resolveConfig, type RunConfig } from '../config';
import { createConsoleUI, type WizardUI } from '../ui';
import {
  runAnalysis,
  PRODUCE_ALL,
  type Produce,
} from '../programs/run-analysis';
import {
  runOptimize,
  maybeObservedUpgrade,
  observedHeadline,
} from '../programs/run-optimize';
import { resolveSmithersOptimizeConfig } from '../smithers/config';
import { runSmithersOptimization } from '../smithers/supervisor';

function setup(argv: Arguments): { cfg: RunConfig; ui: WizardUI } {
  const cfg = resolveConfig(argv);
  const ui = createConsoleUI({
    yes: cfg.yes,
    interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
  });
  return { cfg, ui };
}

function report(ui: WizardUI, artifacts: string[], modeLabel: string): boolean {
  if (artifacts.length === 0) {
    process.stderr.write('\n✖ No artifacts produced.\n');
    process.exitCode = 1;
    return false;
  }
  ui.success(`Done (${modeLabel}). Wrote ${artifacts.length} artifact(s):`);
  process.stdout.write(artifacts.map((a) => `  ${a}`).join('\n') + '\n');
  return true;
}

function fail(e: unknown): void {
  process.stderr.write(`\n✖ ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
}

/** Shared handler body for audit/estimate — differ only in `produce`. */
export function runCommand(argv: Arguments, produce: Produce): void {
  void (async () => {
    const { cfg, ui } = setup(argv);
    try {
      const { artifacts, mode } = await runAnalysis(cfg, ui, produce);
      report(ui, artifacts, mode);
    } catch (e) {
      fail(e);
    }
  })();
}

/**
 * `init`: full cold-start analysis, then a silent observed upgrade when a
 * populated metering DB is present ("it just knows"). The upgrade is offline
 * (no second LLM run); `optimize` is the explicit LLM-tightened path.
 */
export function runInitCommand(argv: Arguments): void {
  void (async () => {
    const { cfg, ui } = setup(argv);
    try {
      const cold = await runAnalysis(cfg, ui, PRODUCE_ALL);
      const upgrade = await maybeObservedUpgrade(cfg, ui);
      const artifacts = [
        ...new Set([...cold.artifacts, ...(upgrade?.artifacts ?? [])]),
      ];
      if (upgrade?.observed) ui.success(observedHeadline(upgrade.observed));
      report(ui, artifacts, upgrade ? `${cold.mode}+observed` : cold.mode);
    } catch (e) {
      fail(e);
    }
  })();
}

/** `optimize`: observed policy tightening from real metered traffic. */
export function runOptimizeCommand(argv: Arguments): void {
  void (async () => {
    const { cfg, ui } = setup(argv);
    try {
      const smithers = resolveSmithersOptimizeConfig(argv, cfg);
      if (smithers) {
        ui.disclose(
          'Smithers reward mode: source config and policy stay read-only; baseline, training database, traces, candidate, and holdout are isolated under --out-dir.',
        );
        const result = await runSmithersOptimization(smithers);
        report(
          ui,
          result.artifacts,
          result.accepted
            ? 'smithers-reward-accepted'
            : 'smithers-reward-rejected',
        );
        if (!result.accepted) {
          ui.warn(result.report.evaluation.failures.join('; '));
          process.exitCode = 2;
        }
        return;
      }
      const r = await runOptimize(cfg, ui);
      if (r.observed) ui.success(observedHeadline(r.observed));
      report(ui, r.artifacts, r.mode);
    } catch (e) {
      fail(e);
    }
  })();
}
