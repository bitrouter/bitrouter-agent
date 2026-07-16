import path from 'node:path';
import os from 'node:os';
import { existsSync } from 'node:fs';

/**
 * Config directory for a BitRouter-branded session. Honors an explicit
 * `PI_CODING_AGENT_DIR` override, otherwise defaults to `~/.bitrouter/agent` so
 * session state, auth, and settings live under the BitRouter brand rather than
 * the host's `~/.pi`.
 */
export function resolveAgentDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PI_CODING_AGENT_DIR;
  if (override && override.trim()) return override;
  return path.join(os.homedir(), '.bitrouter', 'agent');
}

/**
 * Absolute path to the installed pi CLI entry, derived from the pi package's
 * main export (its "." entry) so we never depend on a restricted deep import.
 */
export function resolvePiCli(resolve: (id: string) => string): string {
  const main = resolve('@earendil-works/pi-coding-agent'); // → …/dist/index.js
  return path.join(path.dirname(main), 'cli.js');
}

/** Extension entry within a `@bitrouter/pi` / `bitrouter-pi-provider` checkout. */
const PROVIDER_EXTENSION_SUBPATH = 'extensions/bitrouter.ts';

/**
 * Candidate sibling-checkout locations of `bitrouter-pi-provider`, relative to
 * the agent package root — covering both a normal checkout (`../`) and a git
 * worktree nested under `.claude/worktrees/<name>/` (`../../../../`).
 */
const SIBLING_CANDIDATES = [
  '../bitrouter-pi-provider',
  '../../../../bitrouter-pi-provider',
];

/**
 * Resolve the `@bitrouter/pi` provider extension so the launcher can load it
 * ahead of the agent's own extension — this is what registers the `bitrouter`
 * model provider + OAuth login so a branded session starts on a working model
 * instead of pi's "no model → /login" prompt.
 *
 * Resolution order: an explicit `BITROUTER_PI_EXTENSION` path → the installed
 * npm package (once published) → a sibling `bitrouter-pi-provider` checkout
 * (dev). Returns `undefined` when none is found, so the launcher degrades to the
 * agent extension alone rather than failing to start.
 *
 * `@bitrouter/pi` is intentionally NOT an npm dependency: it is loaded by path
 * (pi runs its `.ts` via jiti), which keeps `pnpm install` working from any git
 * worktree where a relative `file:` dependency could not resolve.
 */
export function resolveProviderExtension(
  resolve: (id: string) => string,
  packageRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = existsSync,
): string | undefined {
  const override = env.BITROUTER_PI_EXTENSION;
  if (override && override.trim()) return override;
  try {
    return resolve('@bitrouter/pi/extensions/bitrouter');
  } catch {
    // Not installed as a package — fall through to a sibling checkout.
  }
  for (const rel of SIBLING_CANDIDATES) {
    const candidate = path.resolve(
      packageRoot,
      rel,
      PROVIDER_EXTENSION_SUBPATH,
    );
    if (exists(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Compose the pi CLI argv: load the provider extension (when resolvable) *before*
 * the agent extension, so the model provider is registered before the branded
 * footer first renders `ctx.model`. All user args are forwarded verbatim.
 */
export function buildPiArgs(
  piCli: string,
  agentExtension: string,
  providerExtension: string | undefined,
  forwardArgs: string[],
): string[] {
  const extensionArgs = providerExtension
    ? ['-e', providerExtension, '-e', agentExtension]
    : ['-e', agentExtension];
  return [piCli, ...extensionArgs, ...forwardArgs];
}
