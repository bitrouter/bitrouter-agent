import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  readObservedEstimate,
  widgetLines,
  startWidgetWatcher,
  COLD_WIDGET_LINE,
} from './watcher';
import { buildRunConfig } from './run-config';
import { seedFixtureDb } from './__fixtures__/seed-db';
import { observedHeadline } from '../programs/run-optimize';

describe('readObservedEstimate (T-M2 — pure, read-only)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'br-watch-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns an estimate from a populated DB and writes nothing', async () => {
    const dbFile = path.join(dir, 'bitrouter.db');
    const seeded = await seedFixtureDb(dbFile, 25);
    const before = (await readdir(dir)).sort();
    const cfg = buildRunConfig(dir, { dbPath: dbFile, sinceDays: 36_500 });
    const est = await readObservedEstimate(cfg);
    const after = (await readdir(dir)).sort();
    expect(after).toEqual(before); // no files created/removed

    if (!seeded) {
      expect(est).toBeNull(); // node:sqlite unavailable → cold
      return;
    }
    expect(est).not.toBeNull();
    expect(est?.observedSpendUsd).toBeGreaterThan(0);
  });

  it('returns null on a cold (missing) DB and writes nothing', async () => {
    const before = (await readdir(dir)).sort();
    const cfg = buildRunConfig(dir, {
      dbPath: path.join(dir, 'nope.db'),
      sinceDays: 36_500,
    });
    expect(await readObservedEstimate(cfg)).toBeNull();
    expect((await readdir(dir)).sort()).toEqual(before);
  });

  it('widgetLines yields the cold line when there is no traffic', async () => {
    const cfg = buildRunConfig(dir, { dbPath: path.join(dir, 'nope.db') });
    expect(await widgetLines(cfg)).toEqual([COLD_WIDGET_LINE]);
  });

  it('widgetLines yields the observed headline when warm', async () => {
    const dbFile = path.join(dir, 'bitrouter.db');
    if (!(await seedFixtureDb(dbFile, 25))) return;
    const cfg = buildRunConfig(dir, { dbPath: dbFile, sinceDays: 36_500 });
    const est = await readObservedEstimate(cfg);
    expect(await widgetLines(cfg)).toEqual([observedHeadline(est!)]);
  });
});

describe('startWidgetWatcher (T-M3 — polling + clean teardown)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('polls on the interval and stops cleanly (no renders after stop)', async () => {
    const lines: string[][] = [];
    let n = 0;
    const load = (): Promise<string[]> => Promise.resolve([`tick-${n++}`]);
    const watcher = startWidgetWatcher(load, (l) => lines.push(l), 1000);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    const afterTwo = lines.length;
    expect(afterTwo).toBeGreaterThanOrEqual(2);

    watcher.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(lines.length).toBe(afterTwo); // timer cleared → no further renders
  });
});
