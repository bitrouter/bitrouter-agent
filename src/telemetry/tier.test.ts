import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { classifyTier, sinceIso } from './index';
import { resolveDbPath } from './db';

describe('classifyTier', () => {
  const base = {
    dialect: 'sqlite' as const,
    fileExists: true,
    sqliteAvailable: true,
    rowCount: 100,
    minRequests: 20,
  };
  it('observed when everything is present and traffic clears the bar', () => {
    expect(classifyTier(base).tier).toBe('observed');
  });
  it('cold: non-sqlite db', () => {
    expect(classifyTier({ ...base, dialect: 'postgres' })).toEqual({
      tier: 'cold',
      reason: 'non-sqlite-db',
    });
  });
  it('cold: no db file', () => {
    expect(classifyTier({ ...base, fileExists: false }).reason).toBe(
      'no-db-file',
    );
  });
  it('cold: sqlite unavailable (old Node)', () => {
    expect(classifyTier({ ...base, sqliteAvailable: false }).reason).toBe(
      'sqlite-unavailable',
    );
  });
  it('cold: insufficient traffic', () => {
    expect(classifyTier({ ...base, rowCount: 5 }).reason).toBe(
      'insufficient-traffic',
    );
  });
});

describe('sinceIso', () => {
  it('subtracts whole days from a fixed now', () => {
    const now = new Date('2026-07-15T00:00:00.000Z');
    expect(sinceIso(7, now)).toBe('2026-07-08T00:00:00.000Z');
  });
});

describe('resolveDbPath', () => {
  let dir: string;
  let fakeHome: string;
  let prevHome: string | undefined;
  let prevBrHome: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'dbpath-'));
    // Point HOME at an empty temp dir so the ~/.bitrouter fallback can't reach
    // the developer's real metering DB and make these tests non-hermetic.
    fakeHome = await mkdtemp(path.join(os.tmpdir(), 'fakehome-'));
    prevHome = process.env.HOME;
    prevBrHome = process.env.BITROUTER_HOME;
    process.env.HOME = fakeHome;
    delete process.env.BITROUTER_HOME;
  });
  afterEach(async () => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevBrHome === undefined) delete process.env.BITROUTER_HOME;
    else process.env.BITROUTER_HOME = prevBrHome;
    await rm(dir, { recursive: true, force: true });
    await rm(fakeHome, { recursive: true, force: true });
  });

  it('defaults to ./bitrouter.db when no config is present', () => {
    const loc = resolveDbPath(dir);
    expect(loc.source).toBe('default');
    expect(loc.dialect).toBe('sqlite');
    expect(loc.file).toBe(path.join(dir, 'bitrouter.db'));
  });

  it('reads database.url from bitrouter.yaml (relative to installDir)', async () => {
    await writeFile(
      path.join(dir, 'bitrouter.yaml'),
      'database:\n  url: sqlite://./data/metering.db\n',
      'utf8',
    );
    const loc = resolveDbPath(dir);
    expect(loc.source).toBe('config');
    expect(loc.file).toBe(path.join(dir, 'data/metering.db'));
  });

  it('classifies a postgres url as non-sqlite', async () => {
    await writeFile(
      path.join(dir, 'bitrouter.yaml'),
      'database:\n  url: postgres://user:pass@localhost/db\n',
      'utf8',
    );
    const loc = resolveDbPath(dir);
    expect(loc.dialect).toBe('postgres');
    expect(loc.file).toBeNull();
  });

  it('honors an explicit override with flag source', () => {
    const loc = resolveDbPath(dir, '/abs/custom.db');
    expect(loc.source).toBe('flag');
    expect(loc.file).toBe('/abs/custom.db');
  });

  it('strips a ?query from a sqlite url', () => {
    const loc = resolveDbPath(dir, 'sqlite://./m.db?mode=rwc&cache=shared');
    expect(loc.file).toBe(path.join(dir, 'm.db'));
  });

  it('falls back to $BITROUTER_HOME/bitrouter.db when cwd has none', async () => {
    await writeFile(path.join(fakeHome, 'bitrouter.db'), 'x', 'utf8');
    process.env.BITROUTER_HOME = fakeHome;
    const loc = resolveDbPath(dir); // dir: empty temp, no config, no db
    expect(loc.source).toBe('home');
    expect(loc.file).toBe(path.join(fakeHome, 'bitrouter.db'));
  });
});
