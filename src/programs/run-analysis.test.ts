import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAnalysis } from './run-analysis';
import type { RunConfig } from '../config';
import type { WizardUI } from '../ui';

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/sample-agent-app',
);

const noopUI: WizardUI = {
  disclose() {},
  step() {},
  warn() {},
  success() {},
  async confirm() {
    return true;
  },
};

function cfg(out: string): RunConfig {
  return {
    installDir: fixture,
    outDir: out,
    yes: true,
    offline: true,
    debug: false,
    windowDays: 30,
    minRequests: 20,
  };
}

describe('runAnalysis (offline)', () => {
  let out: string;
  beforeEach(async () => {
    out = await mkdtemp(path.join(os.tmpdir(), 'run-'));
  });
  afterEach(async () => {
    await rm(out, { recursive: true, force: true });
  });

  it('produces exactly the two artifacts in --out-dir', async () => {
    const res = await runAnalysis(cfg(out), noopUI, {
      audit: true,
    });
    expect(res.mode).toBe('offline');

    const rel = res.artifacts.map((a) => path.relative(out, a)).sort();
    expect(rel).toEqual(['.bitrouter/analysis.json', 'bitrouter-audit.md']);

    // Exactly these entries at the top of out — nothing else written.
    expect((await readdir(out)).sort()).toEqual([
      '.bitrouter',
      'bitrouter-audit.md',
    ]);

    const audit = await readFile(path.join(out, 'bitrouter-audit.md'), 'utf8');
    expect(audit).toContain('Spend surface');
    // The command block's tiers and the prose's economy candidate must be the
    // same model, and any non-stock provider must be called out — a tier on an
    // undeclared provider passes `config validate` and never routes.
    const economy = /--economy (\S+)/.exec(audit)?.[1];
    expect(economy).toBeTruthy();
    expect(audit).toContain(economy!.split(':')[1]);
    const provider = economy!.split(':')[0];
    if (!['openai', 'anthropic', 'google', 'openrouter'].includes(provider)) {
      expect(audit).toContain(`  ${provider}: {}`);
      expect(audit).toContain('fails silently');
    }
    expect(audit).toContain('http://localhost:4356/v1');
    expect(audit).toContain('Uncached list prices');
    expect(audit).toContain('cache-heavy');
    expect(audit).not.toMatch(/\$\d[\d,]*\/(month|mo|yr|year)/i); // no invented bill
    // No unearned percentage: the only percentages allowed are BitRouter's own
    // measured Terminal-Bench figures, which are explicitly attributed.
    expect(audit).not.toMatch(/blended reduction|routine share/i);
    for (const m of audit.match(/[-−]?\d+(\.\d+)?%/g) ?? []) {
      expect(audit).toMatch(/Terminal-Bench 2\.1/);
      expect(['−32.8%', '28.6–32.8%', '32.8%']).toContain(m);
    }

    const analysis = JSON.parse(
      await readFile(path.join(out, '.bitrouter', 'analysis.json'), 'utf8'),
    );
    expect(analysis.schemaVersion).toBe(1);
    expect(analysis.models).toHaveLength(2);
    expect(typeof analysis.estimate.pricedCount).toBe('number');
    expect(analysis.estimate).not.toHaveProperty('blendedReductionPct');
  });

  it('writes no routing config even when the user already has some', async () => {
    const userYaml = '# hand-written\nserver:\n  listen: 0.0.0.0:9999\n';
    const userLock = 'lockfileVersion: 1\npolicies: {}\n';
    await writeFile(path.join(out, 'bitrouter.yaml'), userYaml, 'utf8');
    await writeFile(path.join(out, 'policy-lock.yaml'), userLock, 'utf8');

    const res = await runAnalysis(cfg(out), noopUI, { audit: true });

    // Both user files byte-identical…
    expect(await readFile(path.join(out, 'bitrouter.yaml'), 'utf8')).toBe(
      userYaml,
    );
    expect(await readFile(path.join(out, 'policy-lock.yaml'), 'utf8')).toBe(
      userLock,
    );
    // …and no config-shaped artifact was produced by any path.
    expect(res.artifacts.some((a) => /\.ya?ml$/.test(a))).toBe(false);
    expect((await readdir(out)).sort()).toEqual([
      '.bitrouter',
      'bitrouter-audit.md',
      'bitrouter.yaml',
      'policy-lock.yaml',
    ]);
  });

  it('audit command produces the audit and analysis.json', async () => {
    const res = await runAnalysis(cfg(out), noopUI, {
      audit: true,
    });
    const rel = res.artifacts.map((a) => path.relative(out, a)).sort();
    expect(rel).toEqual(['.bitrouter/analysis.json', 'bitrouter-audit.md']);
  });

  it('estimate command produces only analysis.json', async () => {
    const res = await runAnalysis(cfg(out), noopUI, {
      audit: false,
    });
    const rel = res.artifacts.map((a) => path.relative(out, a));
    expect(rel).toEqual(['.bitrouter/analysis.json']);
  });
});
