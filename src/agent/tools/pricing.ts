import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import {
  priceOf,
  cheapestOpenAlternative,
  blendedRate,
  computeEstimate,
} from '../../pricing/index';
import { mergeAnalysis } from '../../artifacts';

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** Read-only helper: model price + cheapest open alternative from the snapshot. */
export function createPriceLookupTool() {
  return defineTool({
    name: 'registry_price_lookup',
    label: 'Look up model price',
    description:
      'Return the per-Mtok price of a model id and the cheapest open-weight alternative, from the bundled BitRouter registry snapshot.',
    parameters: Type.Object({
      modelId: Type.String({
        description: 'A provider/model id, e.g. openai/gpt-5.4',
      }),
    }),
    async execute(_toolCallId, params) {
      const cur = priceOf(params.modelId);
      const alt = cheapestOpenAlternative();
      const payload = {
        model: params.modelId,
        current: cur
          ? {
              input: cur.input,
              output: cur.output,
              provider: cur.provider,
              blended: round(blendedRate(cur)),
            }
          : null,
        cheapestOpenAlt: alt
          ? {
              id: alt.id,
              input: alt.entry.input,
              output: alt.entry.output,
              blended: round(blendedRate(alt.entry)),
            }
          : null,
      };
      const note = cur
        ? ''
        : '\n(model not found in registry snapshot — use a comparable id or your best judgment)';
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(payload, null, 2) + note,
          },
        ],
        details: {},
      };
    },
  });
}

/**
 * Emit the savings estimate. The agent supplies each frontier model in use and
 * the fraction of its calls that are routine; the host does the price math and
 * writes it into `.bitrouter/analysis.json`.
 */
export function createEmitEstimateTool(
  outDir: string,
  onEmit: (file: string) => void,
) {
  return defineTool({
    name: 'emit_estimate',
    label: 'Emit savings estimate',
    description:
      'Record the savings estimate. Provide each frontier model in use with the fraction of its calls that are routine (0..1). The host computes the rate-card math and writes .bitrouter/analysis.json.',
    parameters: Type.Object({
      models: Type.Array(
        Type.Object({
          id: Type.String({
            description:
              'A frontier model id in use, e.g. anthropic/claude-opus-4.6',
          }),
          routineShare: Type.Number({
            description:
              "Fraction of this model's calls that are routine (0..1).",
          }),
        }),
      ),
    }),
    async execute(_toolCallId, params) {
      const estimate = computeEstimate(params.models);
      const file = await mergeAnalysis(outDir, { estimate });
      onEmit(file);
      const pct = (estimate.blendedReductionPct * 100).toFixed(0);
      return {
        content: [
          {
            type: 'text' as const,
            text: `Recorded estimate for ${estimate.perModel.length} model(s); blended reduction ≈ ${pct}%. Wrote ${file}.`,
          },
        ],
        details: {},
      };
    },
  });
}
