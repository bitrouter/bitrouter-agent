import { resolveTarget, type Target } from './target';
import type { RunConfig } from '../config';

/** A model as returned by BitRouter's enriched `GET /v1/models`. */
export interface DiscoveredModel {
  id: string;
  name?: string;
  reasoning?: boolean;
  contextWindow?: number;
}

/** Raised when BitRouter can't be reached, with a user-actionable hint. */
export class BitrouterUnreachableError extends Error {
  constructor(target: Target, cause: unknown) {
    const hint =
      target.mode === 'cloud'
        ? 'run `bitrouter auth login`, or check --target/BITROUTER_BASE_URL'
        : 'run `bitrouter start` (or check --target/BITROUTER_BASE_URL)';
    super(
      `Could not reach BitRouter at ${target.baseUrl} — ${hint}. Cause: ${String(cause)}`,
    );
    this.name = 'BitrouterUnreachableError';
  }
}

export async function discoverModels(
  target: Target,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoveredModel[]> {
  const headers: Record<string, string> = {};
  if (target.apiKey) headers['Authorization'] = `Bearer ${target.apiKey}`;
  let res: Response;
  try {
    res = await fetchImpl(`${target.baseUrl}/models`, { headers });
  } catch (err) {
    throw new BitrouterUnreachableError(target, err);
  }
  if (!res.ok)
    throw new BitrouterUnreachableError(target, `HTTP ${res.status}`);
  const payload = (await res.json()) as { data?: DiscoveredModel[] };
  return payload.data ?? [];
}

/**
 * Preference order (substring match on the routable id) for the AGENT's own
 * model. Generating a good policy is real reasoning, so we prefer a capable
 * model over the cheapest one — configurable via `--model`.
 */
const PREFERRED = [
  'claude-opus',
  'claude-sonnet',
  'gpt-5',
  'gpt-4o',
  'qwen3-coder',
  'glm-5',
  'glm',
  'kimi',
  'deepseek',
];

/** The pi-addressable id for a discovered model, e.g. `bitrouter/<id>`. */
function toRef(id: string): string {
  return id.startsWith('bitrouter/') ? id : `bitrouter/${id}`;
}

export function selectModelId(
  models: DiscoveredModel[],
  explicit?: string,
): string {
  if (explicit) return toRef(explicit);
  if (models.length === 0) throw new Error('no models discovered');
  for (const pref of PREFERRED) {
    const hit = models.find((m) => m.id.toLowerCase().includes(pref));
    if (hit) return toRef(hit.id);
  }
  return toRef(models[0].id);
}

/**
 * Resolve the agent's own model id up front (before session creation), since
 * the `bitrouter` provider only registers during `bindExtensions`.
 */
export async function pickAgentModel(
  cfg: RunConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ target: Target; modelRef: string }> {
  const target = resolveTarget(cfg.target);
  // An explicit --model still validates reachability so failures surface early.
  const models = await discoverModels(target, fetchImpl);
  return { target, modelRef: selectModelId(models, cfg.model) };
}
