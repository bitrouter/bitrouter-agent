import path from 'node:path';
import { DEFAULT_WINDOW_DAYS, MIN_REQUESTS } from '../telemetry/index';
import type { RunConfig } from '../config';

/** Overrides the pi tools / command / widget may supply for a run. */
export interface PiRunOverrides {
  /** Force the offline / observed-offline path (no LLM egress). Default true. */
  offline?: boolean;
  /** Explicit metering DB path (observed mode); defaults to auto-discovery. */
  dbPath?: string;
  /** Lookback window in days for observed traffic. */
  sinceDays?: number;
  /** Minimum metered requests before trusting an observed estimate. */
  minRequests?: number;
  /** Directory to write artifacts into (defaults to the project root). */
  outDir?: string;
}

/**
 * Build a {@link RunConfig} for a pi-driven invocation without going through
 * yargs. Defaults are deliberately conservative:
 *
 *  - `offline: true` — the extension never triggers a second LLM round-trip or
 *    any network egress unless a caller explicitly opts in. This keeps the
 *    acceptance gate deterministic and honours the zero-egress invariant.
 *  - `yes: true` — a tool/command invocation is itself the user's consent, and
 *    there is no TTY to prompt on mid-tool.
 *
 * `installDir` is always the pi session cwd; artifacts go to `outDir` (the cwd
 * unless overridden). No writes happen here — this is pure resolution.
 */
export function buildRunConfig(cwd: string, o: PiRunOverrides = {}): RunConfig {
  return {
    installDir: cwd,
    outDir: o.outDir ? path.resolve(cwd, o.outDir) : cwd,
    target: 'local',
    yes: true,
    offline: o.offline ?? true,
    debug: false,
    dbOverride: o.dbPath,
    windowDays:
      o.sinceDays && o.sinceDays > 0 ? o.sinceDays : DEFAULT_WINDOW_DAYS,
    minRequests:
      o.minRequests && o.minRequests > 0 ? o.minRequests : MIN_REQUESTS,
  };
}
