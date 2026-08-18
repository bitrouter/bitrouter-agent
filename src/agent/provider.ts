import { resolveTarget, type Target } from './target';
import type { RunConfig } from '../config';
import type { RawModel } from './models';

/** Raised when BitRouter can't be reached, with a user-actionable hint. */
export class BitrouterUnreachableError extends Error {
  constructor(target: Target, cause: unknown) {
    // Name a command that exists: there is no `bitrouter auth login`; the cloud
    // verb is `bitrouter cloud login`, and self-hosted is what v1 supports.
    const hint =
      'run `bitrouter start` (or set BITROUTER_BASE_URL). For BitRouter Cloud, `bitrouter cloud login` — not supported by this wizard';
    super(
      `Could not reach BitRouter at ${target.baseUrl} — ${hint}. Cause: ${String(cause)}`,
    );
    this.name = 'BitrouterUnreachableError';
  }
}

export async function discoverModels(
  target: Target,
  fetchImpl: typeof fetch = fetch,
): Promise<RawModel[]> {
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
  const payload = (await res.json()) as { data?: RawModel[] };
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

/** The pi-addressable ref for a discovered model, e.g. `bitrouter/<id>`. */
function toRef(id: string): string {
  return id.startsWith('bitrouter/') ? id : `bitrouter/${id}`;
}

/** The routable id behind a pi ref — what the daemon expects in `model:`. */
function stripRef(id: string): string {
  return id.startsWith('bitrouter/') ? id.slice('bitrouter/'.length) : id;
}

export function selectModelId(models: RawModel[], explicit?: string): string {
  if (explicit) return toRef(explicit);
  if (models.length === 0) throw new Error('no models discovered');
  for (const pref of PREFERRED) {
    const hit = models.find((m) => m.id.toLowerCase().includes(pref));
    if (hit) return toRef(hit.id);
  }
  return toRef(models[0].id);
}

export interface AgentModelPick {
  target: Target;
  rawModels: RawModel[];
  /** `bitrouter/<id>` reference for the agent's own model. */
  modelRef: string;
}

/**
 * Resolve the agent's own model up front (before session creation), since the
 * `bitrouter` provider only becomes selectable once registered.
 */
export async function pickAgentModel(
  cfg: RunConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<AgentModelPick> {
  const target = await resolveTarget({ cwd: cfg.installDir });
  const rawModels = await discoverModels(target, fetchImpl);
  const modelRef = await pickRoutableModel(
    target,
    rawModels,
    cfg.model,
    fetchImpl,
  );
  return { target, rawModels, modelRef };
}

/**
 * `/v1/models` is a LISTING, not a routability guarantee — a declared model
 * whose provider has no credential 404s at request time. Preflight the chosen
 * model with a one-token completion and fall through to the next candidate.
 */
export async function pickRoutableModel(
  target: Target,
  models: RawModel[],
  explicit?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (explicit) {
    // Preflight the explicit pick as well: a typo'd --model otherwise fails
    // deep inside the session with a raw provider error instead of here.
    const err = await preflight(target, stripRef(explicit), fetchImpl);
    if (err) {
      throw new BitrouterUnreachableError(
        target,
        `--model ${explicit} did not answer (${err}). Check the id against \`bitrouter models\`, and that the provider has a credential.`,
      );
    }
    return toRef(explicit);
  }
  const ordered = orderCandidates(models);
  if (ordered.length === 0) throw new Error('no models discovered');
  let lastErr = 'no candidate answered';
  for (const id of ordered) {
    const err = await preflight(target, id, fetchImpl);
    if (!err) return toRef(id);
    lastErr = `${id}: ${err}`;
  }
  throw new BitrouterUnreachableError(target, `no routable model (${lastErr})`);
}

/** Preferred models first, then everything else. */
export function orderCandidates(models: RawModel[]): string[] {
  const ids = models.map((m) => m.id);
  const ranked = [...ids].sort((a, b) => rank(a) - rank(b));
  return ranked;
}

function rank(id: string): number {
  const lower = id.toLowerCase();
  const i = PREFERRED.findIndex((p) => lower.includes(p));
  return i === -1 ? PREFERRED.length : i;
}

/** Returns null when the model answered, else a short reason. */
async function preflight(
  target: Target,
  id: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (target.apiKey) headers['Authorization'] = `Bearer ${target.apiKey}`;
  try {
    const res = await fetchImpl(`${target.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: id,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    if (res.ok) return null;
    // 401/403 is a credential problem, not an unroutable model — trying every
    // other candidate would report "no routable model" for an auth failure.
    if (res.status === 401 || res.status === 403) {
      throw new BitrouterUnreachableError(
        target,
        `HTTP ${res.status} — the daemon requires a key. Set BITROUTER_API_KEY, or run with \`skip_auth: true\` on loopback.`,
      );
    }
    return `HTTP ${res.status}`;
  } catch (e) {
    return String(e);
  }
}
