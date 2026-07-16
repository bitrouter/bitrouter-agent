import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { registerBitrouterCommand } from './command';
import { createTestPi } from './__fixtures__/harness';

describe('/bitrouter command (T-M5)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'br-cmd-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('registers the command with a description', () => {
    const h = createTestPi({ cwd: dir });
    registerBitrouterCommand(h.pi);
    const cmd = h.commands.get('bitrouter');
    expect(cmd).toBeDefined();
    expect(cmd?.description).toMatch(/policy/i);
  });

  it('runs and reports an artifact summary via ctx.ui', async () => {
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies: { '@anthropic-ai/sdk': '^0.30.0' } }),
      'utf8',
    );
    await writeFile(
      path.join(dir, 'agent.ts'),
      'const m = "claude-opus-4.6";\n',
      'utf8',
    );
    const h = createTestPi({ cwd: dir });
    registerBitrouterCommand(h.pi);
    await h.runCommand('bitrouter');
    expect(h.ui.notifications.length).toBeGreaterThan(0);
    expect(h.ui.notifications.some((n) => /artifact/i.test(n.message))).toBe(
      true,
    );
  });
});
