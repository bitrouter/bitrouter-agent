import path from 'node:path';
import type { Arguments } from 'yargs';
import { DEFAULT_WINDOW_DAYS, MIN_REQUESTS } from './telemetry/index';

/** Everything a run needs, resolved from argv + the environment. */
export interface RunConfig {
  /** The repository being analyzed (always the process cwd). */
  installDir: string;
  /** Where artifacts are written (defaults to installDir). */
  outDir: string;
  /** BitRouter target for the agent's own model. */
  target: 'local' | 'cloud';
  /** Optional explicit agent model id (e.g. `bitrouter/<id>`). */
  model?: string;
  /** Non-interactive: accept the consent disclosure, skip prompts. */
  yes: boolean;
  /** Force the offline static analyzer (no LLM, no code egress). */
  offline: boolean;
  /** Verbose logging. */
  debug: boolean;
  /** Observed mode: metering DB override (a path or `sqlite://` url). */
  dbOverride?: string;
  /** Observed mode: lookback window in days. */
  windowDays: number;
  /** Observed mode: minimum metered requests before trusting the estimate. */
  minRequests: number;
}

function posInt(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function resolveConfig(argv: Arguments): RunConfig {
  const installDir = process.cwd();
  const outDirArg = argv['out-dir'] as string | undefined;
  const outDir = outDirArg ? path.resolve(installDir, outDirArg) : installDir;
  return {
    installDir,
    outDir,
    target: (argv.target as 'local' | 'cloud') ?? 'local',
    model: argv.model ? String(argv.model) : undefined,
    yes: Boolean(argv.yes),
    offline: Boolean(argv.offline),
    debug: Boolean(argv.debug),
    dbOverride: argv.db ? String(argv.db) : undefined,
    windowDays: posInt(argv.since, DEFAULT_WINDOW_DAYS),
    minRequests: posInt(argv['min-requests'], MIN_REQUESTS),
  };
}
