import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkillsFromDir } from '@earendil-works/pi-coding-agent';
import bitrouterExtension, { WIDGET_KEY } from './extension';
import { createTestPi } from './__fixtures__/harness';
import { seedFixtureDb } from './__fixtures__/seed-db';
import { buildRunConfig } from './run-config';
import { readObservedEstimate, COLD_WIDGET_LINE } from './watcher';
import { observedHeadline } from '../programs/run-optimize';
import { diagnoseUserConfig } from '../yaml/validate';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsRoot = path.resolve(here, '../../skills');

interface Details {
  artifacts: string[];
  mode: string;
  headline?: string;
}

/**
 * Tier-A: drive the whole extension headlessly through its programmatic surface
 * (the in-memory ExtensionAPI harness) against fixture data. Deterministic —
 * no network, no live LLM. See TUI-SPEC.md §6.
 */
describe('E2E Tier-A (headless extension drive)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'br-e2e-'));
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({
        dependencies: { '@anthropic-ai/sdk': '^0.30.0', openai: '^4.60.0' },
      }),
      'utf8',
    );
    await writeFile(
      path.join(dir, 'agent.ts'),
      'const model = "claude-opus-4.6"; // planning\nconst mini = "gpt-4o-mini"; // routine summarize\n',
      'utf8',
    );
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('E2E-1 widget warm: session_start paints observedHeadline(readObservedEstimate(cfg))', async () => {
    const seeded = await seedFixtureDb(path.join(dir, 'bitrouter.db'), 25);
    const h = createTestPi({ cwd: dir });
    bitrouterExtension(h.pi);
    await h.fireSessionStart();

    const widget = h.ui.widgets.get(WIDGET_KEY);
    if (!seeded) {
      expect(widget).toEqual([COLD_WIDGET_LINE]);
      await h.fireSessionShutdown();
      return;
    }
    const est = await readObservedEstimate(buildRunConfig(dir));
    expect(est).not.toBeNull();
    expect(widget).toEqual([observedHeadline(est!)]);
    await h.fireSessionShutdown();
  });

  it('E2E-2 optimize tool: returns a headline and writes NO routing config of any kind', async () => {
    const userYaml =
      'providers:\n  - id: anthropic\nmodels:\n  - id: claude-opus-4.6\n';
    await writeFile(path.join(dir, 'bitrouter.yaml'), userYaml, 'utf8');
    const dbFile = path.join(dir, 'bitrouter.db');
    const seeded = await seedFixtureDb(dbFile, 25);

    const h = createTestPi({ cwd: dir });
    bitrouterExtension(h.pi);
    const res = await h.runTool('optimize', {
      dbPath: dbFile,
      sinceDays: 36_500,
    });
    const details = res.details as Details;

    // Zero-write: the user's own policy file is byte-identical.
    expect(await readFile(path.join(dir, 'bitrouter.yaml'), 'utf8')).toBe(
      userYaml,
    );

    if (!seeded) {
      expect(details.mode).toBe('cold');
      return;
    }
    expect(details.mode).toBe('observed-offline');
    expect(details.headline).toBeTruthy();
    const summary = (res.content[0] as { text: string }).text;
    expect(summary).toContain(details.headline!);

    // No config-shaped artifact exists by any path — not the user's file, not a
    // `.proposed.` redirect, not an `.optimized.` proposal.
    const entries = await readdir(dir);
    expect(entries).not.toContain('bitrouter.optimized.yaml');
    expect(entries).not.toContain('bitrouter.proposed.yaml');
    expect(details.artifacts.some((a) => /\.ya?ml$/.test(a))).toBe(false);

    // The diagnostic reads the user's config; it never writes one.
    const diag = await diagnoseUserConfig(dir);
    expect(diag.configPath).toBe(path.join(dir, 'bitrouter.yaml'));
    expect(await readFile(path.join(dir, 'bitrouter.yaml'), 'utf8')).toBe(
      userYaml,
    );
  });

  it('E2E-3 skill + command: /bitrouter registered and bundled skill parses', () => {
    const h = createTestPi({ cwd: dir });
    bitrouterExtension(h.pi);
    expect(h.commands.has('bitrouter')).toBe(true);

    const skills = loadSkillsFromDir({ dir: skillsRoot, source: 'e2e' });
    expect(skills.diagnostics).toEqual([]);
    expect(skills.skills.map((s) => s.name)).toContain('bitrouter');
  });

  it('E2E-4 cold fallback: widget cold line + estimate/audit still produce artifacts, zero-write', async () => {
    const h = createTestPi({ cwd: dir });
    bitrouterExtension(h.pi);
    await h.fireSessionStart();
    expect(h.ui.widgets.get(WIDGET_KEY)).toEqual([COLD_WIDGET_LINE]);

    const outDir = path.join(dir, 'out');
    const estimate = (await h.runTool('estimate', { outDir }))
      .details as Details;
    const audit = (await h.runTool('audit', { outDir })).details as Details;
    expect(estimate.artifacts.length).toBeGreaterThan(0);
    expect(audit.artifacts.length).toBeGreaterThan(0);

    const files = await readdir(outDir);
    expect(files).toContain('bitrouter-audit.md');
    expect(files).toContain('.bitrouter');
    // Zero-write: nothing leaked into the project root.
    expect(await readdir(dir)).not.toContain('bitrouter-audit.md');
    await h.fireSessionShutdown();
  });
});
