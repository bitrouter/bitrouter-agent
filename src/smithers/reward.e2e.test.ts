import { spawn, type ChildProcess } from 'node:child_process';
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runSmithersOptimization } from './supervisor';

const bitrouterBin = process.env.BITROUTER_E2E_BIN;
const fixture = path.resolve('test/fixtures/smithers-reward');
let upstream: ChildProcess | undefined;

async function startFakeUpstream(port: number): Promise<void> {
  upstream = spawn(process.execPath, [path.join(fixture, 'fake-openai.mjs')], {
    env: { ...process.env, FAKE_OPENAI_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('fake OpenAI startup timed out')),
      5_000,
    );
    upstream?.once('error', reject);
    upstream?.once('exit', (code) =>
      reject(new Error(`fake OpenAI exited during startup (${String(code)})`)),
    );
    upstream?.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('fake OpenAI listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

afterAll(() => {
  upstream?.kill('SIGTERM');
});

describe.skipIf(!bitrouterBin)('Smithers reward optimizer real E2E', () => {
  it('trains PR #717 policy evidence and accepts a deterministic cheaper lock', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-reward-e2e-'));
    const source = path.join(root, 'source');
    await mkdir(source);
    const fakePort = Number(process.env.SMITHERS_E2E_UPSTREAM_PORT ?? 45_991);
    const basePort = Number(process.env.SMITHERS_E2E_BASE_PORT ?? 47_560);
    await startFakeUpstream(fakePort);
    const sourceConfig = (
      await readFile(path.join(fixture, 'bitrouter.yaml'), 'utf8')
    ).replaceAll('127.0.0.1:45990', `127.0.0.1:${fakePort}`);
    await writeFile(path.join(source, 'bitrouter.yaml'), sourceConfig);
    await writeFile(
      path.join(source, 'policy-lock.yaml'),
      await readFile(path.join(fixture, 'policy-lock.yaml'), 'utf8'),
    );
    const configBefore = await readFile(
      path.join(source, 'bitrouter.yaml'),
      'utf8',
    );
    const policyBefore = await readFile(
      path.join(source, 'policy-lock.yaml'),
      'utf8',
    );

    const result = await runSmithersOptimization({
      workflow: path.join(fixture, 'workflow.tsx'),
      evaluationCases: path.join(fixture, 'cases.jsonl'),
      suite: 'reward-e2e',
      outDir: path.join(root, 'artifacts'),
      bitrouterConfig: path.join(source, 'bitrouter.yaml'),
      bitrouterBin: bitrouterBin!,
      smithersBin: path.resolve('node_modules/.bin/smithers'),
      basePort,
    });

    expect(result.accepted).toBe(true);
    expect(result.report.baseline).toMatchObject({
      passedCount: 20,
      costPerSuccessMicroUsd: 1_200,
    });
    expect(result.report.candidate).toMatchObject({
      passedCount: 20,
      costPerSuccessMicroUsd: 120,
    });
    expect(result.report.evaluation).toMatchObject({
      accepted: true,
      qualityDrop: 0,
      costReduction: 0.9,
      criticalRegressions: [],
    });
    const runRoot = path.join(root, 'artifacts', 'smithers-optimization');
    const candidate = await readFile(result.artifacts[0], 'utf8');
    expect(candidate).toContain('explore_enabled: false');
    expect(candidate).toContain(': economy\n');
    expect(await readFile(path.join(source, 'bitrouter.yaml'), 'utf8')).toBe(
      configBefore,
    );
    expect(await readFile(path.join(source, 'policy-lock.yaml'), 'utf8')).toBe(
      policyBefore,
    );
    await expect(
      access(path.join(source, 'source-must-not-be-used.db')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
      access(path.join(runRoot, 'baseline', '.smithers', 'executions')),
    ).resolves.toBeUndefined();
    await expect(
      access(
        path.join(
          runRoot,
          'baseline',
          'baseline-evidence',
          'run-artifact.json',
        ),
      ),
    ).resolves.toBeUndefined();
    await expect(
      access(
        path.join(runRoot, 'holdout', 'holdout-evidence', 'run-artifact.json'),
      ),
    ).resolves.toBeUndefined();
    if (process.platform !== 'win32') {
      expect((await stat(runRoot)).mode & 0o777).toBe(0o700);
      for (const artifact of result.artifacts) {
        expect((await stat(artifact)).mode & 0o777).toBe(0o600);
      }
      expect(
        (await stat(path.join(runRoot, 'baseline', 'baseline-outcomes.jsonl')))
          .mode & 0o777,
      ).toBe(0o600);
    }
  }, 120_000);
});
