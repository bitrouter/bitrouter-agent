import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerBitrouterTools } from './tools';
import { createTestPi } from './__fixtures__/harness';
import { seedFixtureDb } from './__fixtures__/seed-db';

const fixtureApp = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/sample-agent-app',
);

interface Details {
  artifacts: string[];
  mode: string;
  headline?: string;
}

describe('bitrouter tools (T-M4)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'br-tools-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('registers optimize, estimate, and audit', () => {
    const h = createTestPi({ cwd: dir });
    registerBitrouterTools(h.pi);
    expect([...h.tools.keys()].sort()).toEqual([
      'audit',
      'estimate',
      'optimize',
    ]);
  });

  it('estimate writes .bitrouter/analysis.json (offline)', async () => {
    const h = createTestPi({ cwd: fixtureApp });
    registerBitrouterTools(h.pi);
    const res = await h.runTool('estimate', { outDir: dir });
    const analysis = JSON.parse(
      await readFile(path.join(dir, '.bitrouter', 'analysis.json'), 'utf8'),
    ) as { models?: unknown[] };
    expect(Array.isArray(analysis.models)).toBe(true);
    expect((res.details as Details).artifacts.length).toBeGreaterThan(0);
  });

  it('audit writes bitrouter-audit.md (offline)', async () => {
    const h = createTestPi({ cwd: fixtureApp });
    registerBitrouterTools(h.pi);
    await h.runTool('audit', { outDir: dir });
    expect(await readdir(dir)).toContain('bitrouter-audit.md');
  });

  it('optimize reports from a warm DB and writes no routing config', async () => {
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies: { '@anthropic-ai/sdk': '^0.30.0' } }),
      'utf8',
    );
    await writeFile(
      path.join(dir, 'agent.ts'),
      'const model = "claude-opus-4.6"; // planning\n',
      'utf8',
    );
    const userYaml =
      'providers:\n  - id: anthropic\nmodels:\n  - id: claude-opus-4.6\n';
    await writeFile(path.join(dir, 'bitrouter.yaml'), userYaml, 'utf8');
    const dbFile = path.join(dir, 'bitrouter.db');
    const seeded = await seedFixtureDb(dbFile, 25);

    const h = createTestPi({ cwd: dir });
    registerBitrouterTools(h.pi);
    const res = await h.runTool('optimize', {
      dbPath: dbFile,
      sinceDays: 36_500,
    });
    const details = res.details as Details;

    // User yaml is byte-identical.
    expect(await readFile(path.join(dir, 'bitrouter.yaml'), 'utf8')).toBe(
      userYaml,
    );

    if (!seeded) {
      expect(details.mode).toBe('cold');
      return;
    }
    expect(details.mode).toBe('observed-offline');
    expect(details.headline).toBeTruthy();
    const files = await readdir(dir);
    expect(files).not.toContain('bitrouter.optimized.yaml');
    expect(files).not.toContain('bitrouter.proposed.yaml');
    expect(files).toContain('bitrouter-optimizer.md');
  });
});
