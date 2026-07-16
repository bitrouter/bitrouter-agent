import path from 'node:path';
import os from 'node:os';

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
