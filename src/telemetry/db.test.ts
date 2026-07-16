import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSqlite, readRequests } from './db';

interface TestRow {
  model: string;
  provider: string;
  prompt: number;
  completion: number;
  charge: number;
  error?: string | null;
  createdAt: string;
}

/** Create a synthetic bitrouter.db matching the daemon's `requests` schema. */
async function makeDb(
  file: string,
  rows: TestRow[],
  opts: { legacy?: boolean } = {},
): Promise<boolean> {
  const sqlite = await loadSqlite();
  if (!sqlite) return false;
  // Full API (exec/run) beyond the read-only shape our reader uses.
  const mod = (await import('node:sqlite')) as unknown as {
    DatabaseSync: new (p: string) => {
      exec(sql: string): void;
      prepare(sql: string): { run(...a: unknown[]): void };
      close(): void;
    };
  };
  const chargeCol = opts.legacy
    ? 'final_charge_micro_usd'
    : 'estimated_charge_micro_usd';
  const db = new mod.DatabaseSync(file);
  db.exec(
    `CREATE TABLE requests (
      request_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, api_key_id TEXT NOT NULL,
      model_id TEXT NOT NULL, provider_id TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL, completion_tokens INTEGER NOT NULL,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      ${chargeCol} INTEGER NOT NULL DEFAULT 0,
      streamed INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER NOT NULL DEFAULT 0,
      generation_time_ms INTEGER NOT NULL DEFAULT 0,
      error TEXT, created_at TEXT NOT NULL
    )`,
  );
  const stmt = db.prepare(
    `INSERT INTO requests (request_id, user_id, api_key_id, model_id, provider_id,
      prompt_tokens, completion_tokens, reasoning_tokens, ${chargeCol}, latency_ms,
      error, created_at)
     VALUES (?, 'u', 'k', ?, ?, ?, ?, 0, ?, 10, ?, ?)`,
  );
  rows.forEach((r, i) =>
    stmt.run(
      `req-${i}`,
      r.model,
      r.provider,
      r.prompt,
      r.completion,
      r.charge,
      r.error ?? null,
      r.createdAt,
    ),
  );
  db.close();
  return true;
}

describe('readRequests', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'brdb-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads rows and maps the current charge column', async () => {
    const file = path.join(dir, 'bitrouter.db');
    const ok = await makeDb(file, [
      {
        model: 'claude-opus-4.6',
        provider: 'anthropic',
        prompt: 100,
        completion: 10,
        charge: 500,
        createdAt: '2026-07-10T00:00:00.000Z',
      },
    ]);
    if (!ok) return; // node:sqlite unavailable on this runtime — skip
    const sqlite = (await loadSqlite())!;
    const res = readRequests(sqlite, file, null);
    expect(res.chargeColumn).toBe('estimated_charge_micro_usd');
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].chargeMicroUsd).toBe(500);
    expect(res.rows[0].modelId).toBe('claude-opus-4.6');
  });

  it('reads the legacy final_charge_micro_usd column', async () => {
    const file = path.join(dir, 'bitrouter.db');
    const ok = await makeDb(
      file,
      [
        {
          model: 'm',
          provider: 'p',
          prompt: 1,
          completion: 1,
          charge: 42,
          createdAt: '2026-07-10T00:00:00.000Z',
        },
      ],
      { legacy: true },
    );
    if (!ok) return;
    const sqlite = (await loadSqlite())!;
    const res = readRequests(sqlite, file, null);
    expect(res.chargeColumn).toBe('final_charge_micro_usd');
    expect(res.rows[0].chargeMicroUsd).toBe(42);
  });

  it('filters by the since cutoff', async () => {
    const file = path.join(dir, 'bitrouter.db');
    const ok = await makeDb(file, [
      {
        model: 'm',
        provider: 'p',
        prompt: 1,
        completion: 1,
        charge: 1,
        createdAt: '2026-07-01T00:00:00.000Z',
      },
      {
        model: 'm',
        provider: 'p',
        prompt: 1,
        completion: 1,
        charge: 1,
        createdAt: '2026-07-14T00:00:00.000Z',
      },
    ]);
    if (!ok) return;
    const sqlite = (await loadSqlite())!;
    const res = readRequests(sqlite, file, '2026-07-10T00:00:00.000Z');
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].createdAt).toBe('2026-07-14T00:00:00.000Z');
  });

  it('returns empty for a missing file', async () => {
    const sqlite = await loadSqlite();
    if (!sqlite) return;
    const res = readRequests(sqlite, path.join(dir, 'nope.db'), null);
    expect(res.rows).toHaveLength(0);
    expect(res.chargeColumn).toBeNull();
  });
});
