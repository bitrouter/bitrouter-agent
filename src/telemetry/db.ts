import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

/**
 * Reads the BitRouter daemon's local metering DB (`bitrouter.db`) — the T1
 * "observed" data source. The daemon writes one `requests` row per settled
 * inference (see bitrouter `apps/bitrouter/src/metering/recorder.rs`); this
 * module never writes to it. To stay WAL-correct and never interfere with the
 * live daemon, we copy the DB (+ its `-wal`/`-shm` sidecars) to a temp dir and
 * read the copy. Everything here is read-only from the user's perspective.
 */

/** One metering row, in the fields the rollup uses. */
export interface RequestRow {
  modelId: string;
  providerId: string;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Micro-USD the daemon estimated for this request (0 when pricing missing). */
  chargeMicroUsd: number;
  latencyMs: number;
  /** Non-null when the request failed. */
  error: string | null;
  /** ISO8601 string (lexically sortable). */
  createdAt: string;
}

/** Minimal shape of the `node:sqlite` builtin we depend on. */
interface SqliteStatement {
  all(...params: unknown[]): Array<Record<string, unknown>>;
}
interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  close(): void;
}
export interface SqliteApi {
  DatabaseSync: new (
    location: string,
    options?: { readOnly?: boolean },
  ) => SqliteDatabase;
}

let warningSuppressed = false;
/** Drop only node:sqlite's ExperimentalWarning so it never pollutes output. */
function suppressSqliteWarning(): void {
  if (warningSuppressed) return;
  warningSuppressed = true;
  const prev = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const msg = typeof warning === 'string' ? warning : warning?.message;
    if (msg && /SQLite is an experimental feature/i.test(msg)) return;
    (prev as (...a: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
}

/**
 * Load the `node:sqlite` builtin. Returns `null` when it is unavailable —
 * on Node < 24 it is gated behind `--experimental-sqlite`, in which case the
 * optimizer degrades to the cold-start rate card rather than crashing.
 */
export async function loadSqlite(): Promise<SqliteApi | null> {
  suppressSqliteWarning();
  try {
    // Variable specifier so tsc/eslint don't hard-resolve the builtin (its
    // type presence varies by @types/node version); we type it ourselves.
    const spec = 'node:sqlite';
    const mod = (await import(spec)) as unknown as Partial<SqliteApi>;
    return typeof mod.DatabaseSync === 'function' ? (mod as SqliteApi) : null;
  } catch {
    return null;
  }
}

export type DbDialect = 'sqlite' | 'postgres' | 'mysql' | 'unknown';

export interface DbLocation {
  /** Absolute path to the sqlite file, or null when not a readable sqlite db. */
  file: string | null;
  dialect: DbDialect;
  source: 'flag' | 'config' | 'home' | 'default';
  /** The raw url/path we resolved from, for user-facing messages. */
  raw: string;
}

function classifyUrl(raw: string, baseDir: string): DbLocation {
  const trimmed = raw.trim();
  if (/^postgres(ql)?:\/\//i.test(trimmed)) {
    return { file: null, dialect: 'postgres', source: 'config', raw: trimmed };
  }
  if (/^mysql:\/\//i.test(trimmed)) {
    return { file: null, dialect: 'mysql', source: 'config', raw: trimmed };
  }
  // sqlite://<path>, sqlite:<path>, or a bare filesystem path. The daemon
  // accepts (and appends) query params like `?mode=rwc` — drop them.
  let p = trimmed.replace(/^sqlite:(\/\/)?/i, '').split('?')[0];
  if (p === ':memory:' || p === '') {
    return { file: null, dialect: 'sqlite', source: 'config', raw: trimmed };
  }
  if (!path.isAbsolute(p)) p = path.resolve(baseDir, p);
  return { file: p, dialect: 'sqlite', source: 'config', raw: trimmed };
}

/**
 * Config directories the daemon searches, in its own priority order:
 * cwd → `$BITROUTER_HOME` → `~/.bitrouter` (see bitrouter `apps/bitrouter/src/
 * paths.rs`; the daemon chdirs into the resolved home, so a relative
 * `database.url` lands beside the config).
 */
function candidateDirs(installDir: string): Array<{
  dir: string;
  source: 'config' | 'home';
}> {
  const out: Array<{ dir: string; source: 'config' | 'home' }> = [
    { dir: installDir, source: 'config' },
  ];
  const push = (dir: string): void => {
    if (!out.some((c) => path.resolve(c.dir) === path.resolve(dir))) {
      out.push({ dir, source: 'home' });
    }
  };
  if (process.env.BITROUTER_HOME) push(process.env.BITROUTER_HOME);
  const home = process.env.HOME ?? process.env.USERPROFILE;
  if (home) push(path.join(home, '.bitrouter'));
  return out;
}

/**
 * Resolve where the metering DB lives:
 * 1. an explicit override (`--db`) — a url or a path;
 * 2. the first `bitrouter.yaml` (cwd → `$BITROUTER_HOME` → `~/.bitrouter`) with
 *    a `database.url` — that config is authoritative for a daemon started there;
 * 3. otherwise the first existing `bitrouter.db` among those same dirs (the
 *    zero-config daemon meters into `~/.bitrouter/bitrouter.db`), falling back
 *    to the cwd default for the "not found" message.
 */
export function resolveDbPath(
  installDir: string,
  override?: string,
): DbLocation {
  if (override && override.trim()) {
    return { ...classifyUrl(override, installDir), source: 'flag' };
  }

  const dirs = candidateDirs(installDir);

  for (const { dir, source } of dirs) {
    const cfgPath = path.join(dir, 'bitrouter.yaml');
    if (!existsSync(cfgPath)) continue;
    try {
      const doc = parseYaml(readFileSync(cfgPath, 'utf8')) as
        { database?: { url?: unknown } } | undefined;
      const url = doc?.database?.url;
      if (typeof url === 'string' && url.trim()) {
        return { ...classifyUrl(url, dir), source };
      }
    } catch {
      // unparseable config — keep looking
    }
  }

  const defaults: DbLocation[] = dirs.map(({ dir, source }) => ({
    file: path.resolve(dir, 'bitrouter.db'),
    dialect: 'sqlite',
    source: source === 'config' ? 'default' : 'home',
    raw: 'sqlite://./bitrouter.db',
  }));
  return defaults.find((c) => c.file && existsSync(c.file)) ?? defaults[0];
}

const num = (v: unknown): number => {
  const n = typeof v === 'bigint' ? Number(v) : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string =>
  typeof v === 'string' ? v : String(v ?? '');

function mapRow(r: Record<string, unknown>): RequestRow {
  return {
    modelId: str(r.model_id),
    providerId: str(r.provider_id),
    promptTokens: num(r.prompt_tokens),
    completionTokens: num(r.completion_tokens),
    reasoningTokens: num(r.reasoning_tokens),
    cacheReadTokens: num(r.cache_read_tokens),
    cacheWriteTokens: num(r.cache_write_tokens),
    chargeMicroUsd: num(r.charge),
    latencyMs: num(r.latency_ms),
    error: r.error == null ? null : str(r.error),
    createdAt: str(r.created_at),
  };
}

/** Copy a sqlite db and its WAL/SHM sidecars into a fresh temp dir. */
function copyToTemp(file: string): { dir: string; copy: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bitrouter-obs-'));
  const copy = path.join(dir, 'bitrouter.db');
  copyFileSync(file, copy);
  for (const suffix of ['-wal', '-shm']) {
    const side = file + suffix;
    if (existsSync(side)) copyFileSync(side, copy + suffix);
  }
  return { dir, copy };
}

export interface ReadResult {
  rows: RequestRow[];
  /** The charge column actually present (current or the pre-OSS legacy name). */
  chargeColumn: 'estimated_charge_micro_usd' | 'final_charge_micro_usd' | null;
}

/**
 * Read `requests` rows from a copy of the metering DB. `sinceIso`, when given,
 * filters to `created_at >= sinceIso` (ISO8601 sorts lexically). Returns an
 * empty result when the file or the `requests` table is absent.
 */
export function readRequests(
  sqlite: SqliteApi,
  file: string,
  sinceIso: string | null,
): ReadResult {
  if (!existsSync(file)) return { rows: [], chargeColumn: null };
  const { dir, copy } = copyToTemp(file);
  try {
    const db = new sqlite.DatabaseSync(copy);
    try {
      const cols = db.prepare('PRAGMA table_info(requests)').all() as Array<{
        name: string;
      }>;
      const names = new Set(cols.map((c) => str(c.name)));
      if (!names.has('model_id')) return { rows: [], chargeColumn: null };
      const chargeColumn = names.has('estimated_charge_micro_usd')
        ? 'estimated_charge_micro_usd'
        : names.has('final_charge_micro_usd')
          ? 'final_charge_micro_usd'
          : null;
      const chargeExpr = chargeColumn ? `COALESCE(${chargeColumn}, 0)` : '0';
      const where = sinceIso ? 'WHERE created_at >= ?' : '';
      const sql =
        `SELECT model_id, provider_id, prompt_tokens, completion_tokens, ` +
        `reasoning_tokens, cache_read_tokens, cache_write_tokens, ` +
        `${chargeExpr} AS charge, latency_ms, error, created_at ` +
        `FROM requests ${where}`;
      const stmt = db.prepare(sql);
      const raw = sinceIso ? stmt.all(sinceIso) : stmt.all();
      return { rows: raw.map(mapRow), chargeColumn };
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
