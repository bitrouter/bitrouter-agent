import { loadSqlite } from '../../telemetry/db';

interface MinimalDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...a: unknown[]): void };
  close(): void;
}

const DDL = `CREATE TABLE requests (
  request_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, api_key_id TEXT NOT NULL,
  model_id TEXT NOT NULL, provider_id TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL, completion_tokens INTEGER NOT NULL,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_charge_micro_usd INTEGER NOT NULL DEFAULT 0,
  streamed INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER NOT NULL DEFAULT 0,
  generation_time_ms INTEGER NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL
)`;

/**
 * Seed a synthetic `bitrouter.db` with `n` metered anthropic requests, matching
 * the daemon's `requests` DDL (mirrors the seeder in
 * `programs/run-optimize.test.ts`). Rows are stamped with **recent** timestamps
 * (spanning ~29h ending now) so they fall inside the default lookback window and
 * the observed path is exercised without a wide `--since`.
 *
 * Returns `false` when `node:sqlite` is unavailable (Node < 24 without
 * `--experimental-sqlite`), so callers can skip warm-path assertions and the
 * suite still passes on older runtimes.
 */
export async function seedFixtureDb(file: string, n = 25): Promise<boolean> {
  const sqlite = await loadSqlite();
  if (!sqlite) return false;
  const mod = (await import('node:sqlite')) as unknown as {
    DatabaseSync: new (p: string) => MinimalDb;
  };
  const db = new mod.DatabaseSync(file);
  db.exec(DDL);
  const stmt = db.prepare(
    `INSERT INTO requests (request_id, user_id, api_key_id, model_id, provider_id,
       prompt_tokens, completion_tokens, reasoning_tokens, estimated_charge_micro_usd,
       latency_ms, error, created_at)
     VALUES (?, 'u', 'k', 'claude-opus-4.6', 'anthropic', 9000, 1000, 0, 20000, 150, NULL, ?)`,
  );
  const now = Date.now();
  const hour = 3_600_000;
  for (let i = 0; i < n; i++) {
    // Half ~1h old, half ~30h old → a ~29h span, all within the default window.
    const at = new Date(now - (i % 2 ? hour : 30 * hour)).toISOString();
    stmt.run(`req-${i}`, at);
  }
  db.close();
  return true;
}
