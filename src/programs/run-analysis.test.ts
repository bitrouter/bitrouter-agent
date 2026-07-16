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
    target: 'local',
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

  it('produces exactly the three artifacts in --out-dir', async () => {
    const res = await runAnalysis(cfg(out), noopUI, {
      yaml: true,
      audit: true,
    });
    expect(res.mode).toBe('offline');

    const rel = res.artifacts.map((a) => path.relative(out, a)).sort();
    expect(rel).toEqual([
      '.bitrouter/analysis.json',
      'bitrouter-audit.md',
      'bitrouter.yaml',
    ]);

    // Exactly these entries at the top of out — nothing else written.
    expect((await readdir(out)).sort()).toEqual([
      '.bitrouter',
      'bitrouter-audit.md',
      'bitrouter.yaml',
    ]);

    const audit = await readFile(path.join(out, 'bitrouter-audit.md'), 'utf8');
    expect(audit).toContain('blended reduction');
    expect(audit).toContain('not an observed bill');
    expect(audit).not.toMatch(/\$\d[\d,]*\/(month|mo|yr|year)/i); // no invented bill

    const analysis = JSON.parse(
      await readFile(path.join(out, '.bitrouter', 'analysis.json'), 'utf8'),
    );
    expect(analysis.schemaVersion).toBe(1);
    expect(analysis.models).toHaveLength(2);
    expect(typeof analysis.estimate.blendedReductionPct).toBe('number');
  });

  it('never overwrites an existing user bitrouter.yaml (writes a proposal instead)', async () => {
    const userYaml = '# hand-written\nserver:\n  listen: 0.0.0.0:9999\n';
    await writeFile(path.join(out, 'bitrouter.yaml'), userYaml, 'utf8');

    const res = await runAnalysis(cfg(out), noopUI, {
      yaml: true,
      audit: false,
    });

    // The user's file is untouched…
    expect(await readFile(path.join(out, 'bitrouter.yaml'), 'utf8')).toBe(
      userYaml,
    );
    // …and the generated policy went to a proposal file instead.
    expect(
      res.artifacts.some((a) => a.endsWith('bitrouter.proposed.yaml')),
    ).toBe(true);
    const proposed = await readFile(
      path.join(out, 'bitrouter.proposed.yaml'),
      'utf8',
    );
    expect(proposed).toContain('providers:');
  });

  it('audit command produces no yaml', async () => {
    const res = await runAnalysis(cfg(out), noopUI, {
      yaml: false,
      audit: true,
    });
    const rel = res.artifacts.map((a) => path.relative(out, a)).sort();
    expect(rel).toEqual(['.bitrouter/analysis.json', 'bitrouter-audit.md']);
  });

  it('estimate command produces only analysis.json', async () => {
    const res = await runAnalysis(cfg(out), noopUI, {
      yaml: false,
      audit: false,
    });
    const rel = res.artifacts.map((a) => path.relative(out, a));
    expect(rel).toEqual(['.bitrouter/analysis.json']);
  });
});
