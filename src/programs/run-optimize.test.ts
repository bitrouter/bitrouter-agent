import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runOptimize } from './run-optimize';
import { loadSqlite } from '../telemetry/db';
import type { RunConfig } from '../config';
import type { WizardUI } from '../ui';

const noopUI: WizardUI = {
  disclose() {},
  step() {},
  warn() {},
  success() {},
  async confirm() {
    return true;
  },
};

function cfg(installDir: string, out: string): RunConfig {
  return {
    installDir,
    outDir: out,
    yes: true,
    offline: true, // exercise the deterministic path (no LLM, no daemon)
    debug: false,
    // Pin the DB to the temp repo so the test never reads the machine's real
    // ~/.bitrouter/bitrouter.db (the new home-dir fallback would otherwise).
    dbOverride: path.join(installDir, 'bitrouter.db'),
    windowDays: 36_500, // wide window so fixed fixture timestamps are included
    minRequests: 20,
  };
}

/** Seed a synthetic bitrouter.db with `n` metered anthropic requests. */
async function seedDb(file: string, n: number): Promise<boolean> {
  const sqlite = await loadSqlite();
  if (!sqlite) return false;
  const mod = (await import('node:sqlite')) as unknown as {
    DatabaseSync: new (p: string) => {
      exec(sql: string): void;
      prepare(sql: string): { run(...a: unknown[]): void };
      close(): void;
    };
  };
  const db = new mod.DatabaseSync(file);
  db.exec(
    `CREATE TABLE requests (
      request_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, api_key_id TEXT NOT NULL,
      model_id TEXT NOT NULL, provider_id TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL, completion_tokens INTEGER NOT NULL,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_charge_micro_usd INTEGER NOT NULL DEFAULT 0,
      streamed INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER NOT NULL DEFAULT 0,
      generation_time_ms INTEGER NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL
    )`,
  );
  const stmt = db.prepare(
    `INSERT INTO requests (request_id, user_id, api_key_id, model_id, provider_id,
      prompt_tokens, completion_tokens, reasoning_tokens, estimated_charge_micro_usd,
      latency_ms, error, created_at)
     VALUES (?, 'u', 'k', 'claude-opus-4.6', 'anthropic', 9000, 1000, 0, 20000, 150, NULL, ?)`,
  );
  for (let i = 0; i < n; i++) {
    stmt.run(
      `req-${i}`,
      i % 2 ? '2024-06-03T00:00:00.000Z' : '2024-06-01T00:00:00.000Z',
    );
  }
  db.close();
  return true;
}

describe('runOptimize', () => {
  let installDir: string;
  let out: string;
  beforeEach(async () => {
    installDir = await mkdtemp(path.join(os.tmpdir(), 'opt-in-'));
    out = await mkdtemp(path.join(os.tmpdir(), 'opt-out-'));
    await writeFile(
      path.join(installDir, 'package.json'),
      JSON.stringify({ dependencies: { '@anthropic-ai/sdk': '^0.30.0' } }),
      'utf8',
    );
    await writeFile(
      path.join(installDir, 'agent.ts'),
      'const model = "claude-opus-4.6"; // planning\n',
      'utf8',
    );
  });
  afterEach(async () => {
    await rm(installDir, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  });

  it('emits observed artifacts from a populated metering DB', async () => {
    const seeded = await seedDb(path.join(installDir, 'bitrouter.db'), 25);
    const res = await runOptimize(cfg(installDir, out), noopUI);

    if (!seeded) {
      // node:sqlite unavailable — the optimizer must still degrade gracefully.
      expect(res.mode).toBe('cold');
      return;
    }

    expect(res.mode).toBe('observed-offline');
    expect(res.observed?.observedSpendUsd).toBeGreaterThan(0);

    const files = await readdir(out);
    expect(files).toContain('bitrouter-optimizer.md');
    expect(files).not.toContain('bitrouter.optimized.yaml');

    const analysis = JSON.parse(
      await readFile(path.join(out, '.bitrouter', 'analysis.json'), 'utf8'),
    ) as { observed?: { perModel: unknown[] } };
    expect(analysis.observed?.perModel.length).toBeGreaterThan(0);

    // Zero-write: nothing was written into the analyzed repo except our seed.
    const inRepo = await readdir(installDir);
    expect(inRepo).not.toContain('bitrouter-optimizer.md');
    expect(inRepo).not.toContain('bitrouter.optimized.yaml');
    // No config of any kind, anywhere.
    expect(res.artifacts.some((a) => /\.ya?ml$/.test(a))).toBe(false);
  });

  it('degrades to an audit-only cold-start when there is no metering DB (never regenerates bitrouter.yaml)', async () => {
    const res = await runOptimize(cfg(installDir, out), noopUI);
    expect(res.mode).toBe('cold');
    const files = await readdir(out);
    expect(files).toContain('bitrouter-audit.md');
    expect(files).not.toContain('bitrouter.yaml'); // optimize must not touch the baseline
    const analysis = await readdir(path.join(out, '.bitrouter'));
    expect(analysis).toContain('analysis.json');
  });

  it('degrades to cold (db-unreadable) instead of crashing on a corrupt DB', async () => {
    await writeFile(
      path.join(installDir, 'bitrouter.db'),
      'not a database',
      'utf8',
    );
    const sqlite = await loadSqlite();
    const res = await runOptimize(cfg(installDir, out), noopUI);
    // With node:sqlite present the open throws → cold; without it, cold anyway.
    expect(res.mode).toBe('cold');
    if (sqlite) {
      const files = await readdir(out);
      expect(files).toContain('bitrouter-audit.md');
      expect(files).not.toContain('bitrouter.yaml');
    }
  });
});
