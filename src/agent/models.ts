/** One entry from BitRouter's `GET /v1/models` (enriched fields optional). */
export interface RawModel {
  id: string;
  name?: string;
  reasoning?: boolean;
  input_modalities?: string[];
  context_window?: number;
  max_output_tokens?: number;
  cost?: {
    input?: number;
    output?: number;
    cache_read?: number;
    cache_write?: number;
  };
}

/** A model entry in the shape pi's `ModelRegistry.registerProvider` expects. */
export interface ProviderModel {
  id: string;
  name: string;
  reasoning: boolean;
  input: ('text' | 'image')[];
  contextWindow: number;
  maxTokens: number;
  cost: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
}

const DEFAULT_CONTEXT = 128000;
const DEFAULT_MAX_TOKENS = 4096;
const INPUT_MODALITIES = new Set(['text', 'image']);

/**
 * Map a `/v1/models` entry to pi's provider-model shape. Mirrors
 * `@bitrouter/pi`'s `mapDiscoveredModel`; cost defaults to 0 when the daemon's
 * model list isn't cost-enriched (the savings estimate sources prices from the
 * registry, not this endpoint — see SPEC §12).
 */
export function mapToProviderModel(m: RawModel): ProviderModel {
  const c = m.cost ?? {};
  const raw =
    m.input_modalities && m.input_modalities.length > 0
      ? m.input_modalities
      : ['text'];
  const input = raw.filter((x): x is 'text' | 'image' =>
    INPUT_MODALITIES.has(x),
  );
  return {
    id: m.id,
    name: m.name ?? m.id,
    reasoning: m.reasoning ?? false,
    input: input.length > 0 ? input : ['text'],
    contextWindow: m.context_window ?? DEFAULT_CONTEXT,
    maxTokens: m.max_output_tokens ?? DEFAULT_MAX_TOKENS,
    cost: {
      input: c.input ?? 0,
      output: c.output ?? 0,
      cacheRead: c.cache_read ?? 0,
      cacheWrite: c.cache_write ?? 0,
    },
  };
}
