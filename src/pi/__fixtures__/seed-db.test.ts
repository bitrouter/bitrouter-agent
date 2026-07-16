import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { seedFixtureDb } from './seed-db';
import { gatherObserved } from '../../telemetry/index';

/**
 * The E2E gate rests on this fixture, so the seeder itself is trusted here: a
 * seeded DB must read back as `observed` traffic via the real telemetry path.
 */
describe('seedFixtureDb fixture helper', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'br-seed-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('produces a DB that gatherObserved reads as observed traffic', async () => {
    const dbFile = path.join(dir, 'bitrouter.db');
    const seeded = await seedFixtureDb(dbFile, 25);
    const gather = await gatherObserved(dir, {
      dbOverride: dbFile,
      windowDays: 36_500,
      minRequests: 20,
    });
    if (!seeded) {
      expect(gather.tier).toBe('cold'); // node:sqlite unavailable
      return;
    }
    expect(gather.tier).toBe('observed');
    expect(gather.rowCount).toBe(25);
    expect(gather.rollup).not.toBeNull();
  });
});
