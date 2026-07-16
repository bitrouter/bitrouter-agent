import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { runOptimize, observedHeadline } from '../programs/run-optimize';
import { createPiUI } from './ui-adapter';
import { buildRunConfig } from './run-config';

/**
 * Register the `/bitrouter` slash command. It runs the observed optimizer over
 * the current project and reports through `ctx.ui`. Like the tools, it defaults
 * to the offline / observed-offline path (no LLM egress) and never overwrites
 * the user's own `bitrouter.yaml`.
 */
export function registerBitrouterCommand(pi: ExtensionAPI): void {
  pi.registerCommand('bitrouter', {
    description:
      'Analyze observed BitRouter savings and propose a tightened routing policy',
    handler: async (_args, ctx) => {
      const cfg = buildRunConfig(ctx.cwd);
      const ui = createPiUI(ctx);
      const r = await runOptimize(cfg, ui);
      if (r.observed) ui.success(observedHeadline(r.observed));
      ui.success(
        r.artifacts.length > 0
          ? `Wrote ${r.artifacts.length} artifact(s) (${r.mode}).`
          : `No artifacts produced (${r.mode}).`,
      );
    },
  });
}
