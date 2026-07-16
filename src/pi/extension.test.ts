import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import bitrouterExtension, { WIDGET_KEY } from './extension';
import { createTestPi } from './__fixtures__/harness';
import { buildRunConfig } from './run-config';
import { readObservedEstimate, COLD_WIDGET_LINE } from './watcher';
import { observedHeadline } from '../programs/run-optimize';
import { seedFixtureDb } from './__fixtures__/seed-db';

describe('bitrouterExtension (T-M3)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'br-ext-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('paints the observed headline on session_start with a warm DB', async () => {
    const seeded = await seedFixtureDb(path.join(dir, 'bitrouter.db'), 25);
    const h = createTestPi({ cwd: dir });
    bitrouterExtension(h.pi);
    await h.fireSessionStart();

    const widget = h.ui.widgets.get(WIDGET_KEY);
    if (!seeded) {
      expect(widget).toEqual([COLD_WIDGET_LINE]);
      return;
    }
    const est = await readObservedEstimate(buildRunConfig(dir));
    expect(est).not.toBeNull();
    expect(widget).toEqual([observedHeadline(est!)]);
    await h.fireSessionShutdown();
  });

  it('paints the cold line on session_start with no DB', async () => {
    const h = createTestPi({ cwd: dir });
    bitrouterExtension(h.pi);
    await h.fireSessionStart();
    expect(h.ui.widgets.get(WIDGET_KEY)).toEqual([COLD_WIDGET_LINE]);
    await h.fireSessionShutdown();
  });

  it('clears the exact poll interval on session_shutdown (no leaked handle)', async () => {
    const setSpy = vi.spyOn(globalThis, 'setInterval');
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const h = createTestPi({ cwd: dir });
    bitrouterExtension(h.pi);
    await h.fireSessionStart();

    const timerId = setSpy.mock.results.at(-1)?.value;
    expect(timerId).toBeDefined();

    await h.fireSessionShutdown();
    expect(clearSpy).toHaveBeenCalledWith(timerId);

    setSpy.mockRestore();
    clearSpy.mockRestore();
  });
});
