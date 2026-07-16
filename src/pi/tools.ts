import path from 'node:path';
import { Type, type Static } from 'typebox';
import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { runOptimize, observedHeadline } from '../programs/run-optimize';
import { runAnalysis, type Produce } from '../programs/run-analysis';
import { createPiUI } from './ui-adapter';
import { buildRunConfig, type PiRunOverrides } from './run-config';

/** Shared parameter schema for every BitRouter tool. */
const paramsSchema = Type.Object({
  offline: Type.Optional(
    Type.Boolean({
      description:
        'Run the deterministic offline / observed-offline path (no LLM egress). Defaults to true.',
    }),
  ),
  dbPath: Type.Optional(
    Type.String({
      description:
        'Path to a bitrouter.db metering database for observed mode (defaults to auto-discovery).',
    }),
  ),
  sinceDays: Type.Optional(
    Type.Number({
      description: 'Lookback window in days for observed traffic.',
    }),
  ),
  minRequests: Type.Optional(
    Type.Number({
      description:
        'Minimum metered requests before trusting an observed estimate.',
    }),
  ),
  outDir: Type.Optional(
    Type.String({
      description:
        'Directory to write artifacts into (defaults to the project root).',
    }),
  ),
});

/** Input shape shared by the `optimize` / `estimate` / `audit` tools. */
export type BitrouterToolInput = Static<typeof paramsSchema>;

/** Structured details returned alongside each tool's text summary. */
export interface BitrouterToolDetails {
  artifacts: string[];
  mode: string;
  headline?: string;
}

function overrides(p: BitrouterToolInput): PiRunOverrides {
  return {
    offline: p.offline,
    dbPath: p.dbPath,
    sinceDays: p.sinceDays,
    minRequests: p.minRequests,
    outDir: p.outDir,
  };
}

function artifactLines(outDir: string, artifacts: string[]): string {
  if (artifacts.length === 0) return '  (no artifacts)';
  return artifacts.map((a) => `  ${path.relative(outDir, a) || a}`).join('\n');
}

/**
 * Register the `optimize`, `estimate`, and `audit` tools. Each is a thin wrapper
 * that builds a {@link RunConfig} from the pi session cwd, drives the reused
 * program through {@link createPiUI}, and returns a short text summary plus the
 * artifact paths. No business logic lives here.
 */
export function registerBitrouterTools(pi: ExtensionAPI): void {
  pi.registerTool(
    defineTool({
      name: 'optimize',
      label: 'BitRouter Optimize',
      description:
        'Tighten the BitRouter routing policy from real metered traffic. Reads the local bitrouter.db, writes an observed report and a proposed bitrouter.optimized.yaml (never overwriting your bitrouter.yaml), and degrades to a cold-start audit when there is not enough traffic yet.',
      promptSnippet:
        'Propose a tightened BitRouter routing policy from observed metered traffic',
      promptGuidelines: [
        'Use optimize when the user wants to reduce LLM spend by tightening their BitRouter routing policy from observed traffic.',
      ],
      parameters: paramsSchema,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const cfg = buildRunConfig(ctx.cwd, overrides(params));
        const r = await runOptimize(cfg, createPiUI(ctx));
        const headline = r.observed ? observedHeadline(r.observed) : undefined;
        const text = [
          headline ?? `optimize: ${r.mode}`,
          `Wrote ${r.artifacts.length} artifact(s):`,
          artifactLines(cfg.outDir, r.artifacts),
        ].join('\n');
        const details: BitrouterToolDetails = {
          artifacts: r.artifacts,
          mode: r.mode,
          headline,
        };
        return { content: [{ type: 'text', text }], details };
      },
    }),
  );

  registerAnalysisTool(pi, {
    name: 'estimate',
    label: 'BitRouter Estimate',
    description:
      'Estimate the savings from routing this codebase through BitRouter. Scans the code locally and writes .bitrouter/analysis.json. No policy file is written.',
    promptSnippet:
      'Estimate BitRouter savings for this codebase (writes analysis.json)',
    guideline:
      'Use estimate when the user asks how much they could save by routing this codebase through BitRouter.',
    produce: { yaml: false, audit: false },
  });

  registerAnalysisTool(pi, {
    name: 'audit',
    label: 'BitRouter Audit',
    description:
      'Audit this codebase and estimate savings without writing a policy file. Writes bitrouter-audit.md and .bitrouter/analysis.json.',
    promptSnippet:
      'Audit this codebase for BitRouter routing opportunities (writes bitrouter-audit.md)',
    guideline:
      'Use audit when the user wants a written review of routing opportunities without changing any policy file.',
    produce: { yaml: false, audit: true },
  });
}

function registerAnalysisTool(
  pi: ExtensionAPI,
  spec: {
    name: string;
    label: string;
    description: string;
    promptSnippet: string;
    guideline: string;
    produce: Produce;
  },
): void {
  pi.registerTool(
    defineTool({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      promptSnippet: spec.promptSnippet,
      promptGuidelines: [spec.guideline],
      parameters: paramsSchema,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const cfg = buildRunConfig(ctx.cwd, overrides(params));
        const r = await runAnalysis(cfg, createPiUI(ctx), spec.produce);
        const text = [
          `${spec.name}: ${r.mode}`,
          `Wrote ${r.artifacts.length} artifact(s):`,
          artifactLines(cfg.outDir, r.artifacts),
        ].join('\n');
        const details: BitrouterToolDetails = {
          artifacts: r.artifacts,
          mode: r.mode,
        };
        return { content: [{ type: 'text', text }], details };
      },
    }),
  );
}
