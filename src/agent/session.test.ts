import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAnalysisSession } from './session';
import type { Target } from './target';

/**
 * Zero-write regression guard.
 *
 * `ModelRuntime.create()` defaults to a FILE-backed credential store and writes
 * `<agentDir>/auth.json` on construction. The wizard's zero-write invariant says
 * it writes only inside `--out-dir`, so `createAnalysisSession` must pass an
 * in-memory credential store. Nothing else covered this path: the session is
 * only constructed by `runOnline`, so `init --offline` and both e2e modes never
 * reach it, and a regression here would have shipped silently.
 */
describe('createAnalysisSession', () => {
  const cleanup: string[] = [];
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;

  afterEach(async () => {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    await Promise.all(
      cleanup.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it('writes nothing into the pi agent dir', async () => {
    const agentDir = await mkdtemp(path.join(os.tmpdir(), 'br-agentdir-'));
    const installDir = await mkdtemp(path.join(os.tmpdir(), 'br-cwd-'));
    cleanup.push(agentDir, installDir);
    process.env.PI_CODING_AGENT_DIR = agentDir;

    const target: Target = {
      mode: 'local',
      baseUrl: 'http://127.0.0.1:4356/v1',
      authHeader: false,
      source: 'default',
    };

    const session = await createAnalysisSession({
      installDir,
      target,
      rawModels: [{ id: 'test-model' }],
      modelRef: 'bitrouter/test-model',
      customTools: [],
    });

    expect(session).toBeTruthy();
    expect(await readdir(agentDir)).toEqual([]);
  });
});
