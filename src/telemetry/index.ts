import { existsSync } from 'node:fs';
import {
  loadSqlite,
  readRequests,
  resolveDbPath,
  type DbDialect,
  type DbLocation,
  type RequestRow,
} from './db';
import { rollup, type Rollup } from './rollup';

export * from './db';
export * from './rollup';
export * from './observed';

/** Minimum metered requests in the window before we trust an observed estimate. */
export const MIN_REQUESTS = 20;
/** Default lookback window for the observed rollup. */
export const DEFAULT_WINDOW_DAYS = 30;

export type ColdReason =
  | 'non-sqlite-db'
  | 'no-db-file'
  | 'sqlite-unavailable'
  | 'db-unreadable'
  | 'insufficient-traffic';

/** ISO cutoff `windowDays` before `now`. */
export function sinceIso(windowDays: number, now: Date = new Date()): string {
  return new Date(now.getTime() - windowDays * 86_400_000).toISOString();
}

/** Pure tier decision — kept separate from I/O so it is trivially testable. */
export function classifyTier(args: {
  dialect: DbDialect;
  fileExists: boolean;
  sqliteAvailable: boolean;
  rowCount: number;
  minRequests: number;
}): { tier: 'cold' | 'observed'; reason?: ColdReason } {
  if (args.dialect !== 'sqlite')
    return { tier: 'cold', reason: 'non-sqlite-db' };
  if (!args.fileExists) return { tier: 'cold', reason: 'no-db-file' };
  if (!args.sqliteAvailable) {
    return { tier: 'cold', reason: 'sqlite-unavailable' };
  }
  if (args.rowCount < args.minRequests) {
    return { tier: 'cold', reason: 'insufficient-traffic' };
  }
  return { tier: 'observed' };
}

export interface GatherOptions {
  dbOverride?: string;
  windowDays: number;
  minRequests: number;
  now?: Date;
}

export interface GatherResult {
  tier: 'cold' | 'observed';
  reason?: ColdReason;
  location: DbLocation;
  since: string;
  rowCount: number;
  /** Present only when tier === 'observed'. */
  rollup: Rollup | null;
}

/**
 * Locate and read the metering DB, returning the tier and (when observed) the
 * rollup. Used identically by the `optimize` command and by `init`'s silent
 * upgrade. Never writes to the user's DB.
 */
export async function gatherObserved(
  installDir: string,
  opts: GatherOptions,
): Promise<GatherResult> {
  const location = resolveDbPath(installDir, opts.dbOverride);
  const since = sinceIso(opts.windowDays, opts.now);

  const fileExists = location.file != null && existsSync(location.file);
  if (location.dialect !== 'sqlite' || !location.file || !fileExists) {
    const { tier, reason } = classifyTier({
      dialect: location.dialect,
      fileExists,
      sqliteAvailable: true,
      rowCount: 0,
      minRequests: opts.minRequests,
    });
    return { tier, reason, location, since, rowCount: 0, rollup: null };
  }

  const sqlite = await loadSqlite();
  if (!sqlite) {
    return {
      tier: 'cold',
      reason: 'sqlite-unavailable',
      location,
      since,
      rowCount: 0,
      rollup: null,
    };
  }

  let rows: RequestRow[];
  try {
    ({ rows } = readRequests(sqlite, location.file, since));
  } catch {
    // Corrupt / locked / unexpected-schema DB, or a torn WAL copy — never crash
    // the wizard over telemetry; fall back to the cold-start rate card.
    return {
      tier: 'cold',
      reason: 'db-unreadable',
      location,
      since,
      rowCount: 0,
      rollup: null,
    };
  }
  const { tier, reason } = classifyTier({
    dialect: 'sqlite',
    fileExists: true,
    sqliteAvailable: true,
    rowCount: rows.length,
    minRequests: opts.minRequests,
  });
  return {
    tier,
    reason,
    location,
    since,
    rowCount: rows.length,
    rollup: tier === 'observed' ? rollup(rows) : null,
  };
}
