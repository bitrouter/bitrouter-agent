/**
 * Resolves the BitRouter endpoint the agent's own model is routed through.
 * Reads the same env vars as the `@bitrouter/pi` provider package
 * (`BITROUTER_TARGET` / `BITROUTER_BASE_URL` / `BITROUTER_API_KEY`) so the
 * host-side model discovery and the in-agent provider agree on one endpoint.
 */
export interface Target {
  mode: 'local' | 'cloud';
  /** Base URL including the `/v1` suffix. */
  baseUrl: string;
  /** A `brvk_` key for local key-auth (cloud auth is deferred past v1). */
  apiKey?: string;
  authHeader: boolean;
}

const LOCAL_DEFAULT = 'http://127.0.0.1:4356/v1';
const CLOUD_DEFAULT = 'https://api.bitrouter.ai/v1';

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function resolveTarget(
  mode: 'local' | 'cloud',
  env: NodeJS.ProcessEnv = process.env,
): Target {
  const envMode =
    env.BITROUTER_TARGET === 'local' || env.BITROUTER_TARGET === 'cloud'
      ? env.BITROUTER_TARGET
      : mode;
  const baseUrl = env.BITROUTER_BASE_URL
    ? stripTrailingSlash(env.BITROUTER_BASE_URL)
    : envMode === 'cloud'
      ? CLOUD_DEFAULT
      : LOCAL_DEFAULT;
  // Local supports an explicit brvk_ key; the daemon defaults to skip_auth so a
  // missing key is fine on loopback. Cloud credential reuse lands in a later
  // milestone (see SPEC §8).
  const apiKey = envMode === 'cloud' ? undefined : env.BITROUTER_API_KEY;
  return { mode: envMode, baseUrl, apiKey, authHeader: Boolean(apiKey) };
}
