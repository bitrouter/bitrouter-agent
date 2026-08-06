import { spawn, type ChildProcess } from 'node:child_process';
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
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
const fixtureRequestKey =
  'smithers|chat_completions|opening|bitrouter-reward-e2e|answer|-|none|small|none|low|low|low|low|medium|medium|';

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
  delete process.env.FAKE_OPENAI_API_KEY;
});

describe.skipIf(!bitrouterBin)('Smithers reward optimizer real E2E', () => {
  it('trains PR #717 policy evidence and accepts a deterministic cheaper lock', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-reward-e2e-'));
    process.env.FAKE_OPENAI_API_KEY = 'local-test';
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
      evaluationCases: path.join(fixture, 'evaluation-cases.jsonl'),
      trainingCases: path.join(fixture, 'training-cases.jsonl'),
      suite: 'reward-e2e',
      outDir: path.join(root, 'artifacts'),
      bitrouterConfig: path.join(source, 'bitrouter.yaml'),
      bitrouterBin: bitrouterBin!,
      smithersBin: path.resolve('node_modules/.bin/smithers'),
      basePort,
      requestKey: fixtureRequestKey,
      minEvaluationCases: 4,
      maxEvaluationCases: 4,
      costPolicy: {
        strong: {
          route: 'strong:strong-model',
          providerId: 'strong',
          modelId: 'strong-model',
          rates: {
            uncachedInput: 10,
            cacheRead: 10,
            cacheWrite: 10,
            output: 10,
          },
        },
        economy: {
          route: 'economy:economy-model',
          providerId: 'economy',
          modelId: 'economy-model',
          authoritativeCloud: false,
        },
      },
    });

    expect(result.accepted).toBe(true);
    expect(result.report.baseline).toMatchObject({
      passedCount: 4,
      costPerSuccessMicroUsd: 1_200,
    });
    expect(result.report.candidate).toMatchObject({
      passedCount: 4,
      costPerSuccessMicroUsd: 120,
    });
    expect(result.report.evaluation).toMatchObject({
      accepted: true,
      qualityDrop: 0,
      costReduction: 0.9,
      criticalRegressions: [],
    });
    expect(result.report).toMatchObject({
      schemaVersion: 2,
      accepted: true,
      acceptanceFailures: [],
      evaluationCases: 4,
      trainingCases: 3,
      explorationTargetSelection: {
        strategy: 'explicit',
        requestKey: fixtureRequestKey,
      },
      budget: {
        maximumMicroUsd: 5_000_000,
        spentMicroUsd: 0,
      },
      candidatePolicy: {
        lockedTier: 'economy',
        learnerEnabled: false,
        deterministic: true,
        maxDowngradedRequestsPerSession: 3,
      },
    });
    const runRoot = path.join(root, 'artifacts', 'smithers-optimization');
    const candidate = await readFile(result.artifacts[0], 'utf8');
    expect(candidate).toMatch(/\n\s+enabled: false\n/);
    expect(candidate).toContain('explore_enabled: false');
    expect(candidate).toContain('max_downgraded_requests_per_session: 3');
    expect(candidate).toContain(': economy\n');
    const manifest = JSON.parse(
      await readFile(path.join(runRoot, 'experiment-manifest.json'), 'utf8'),
    ) as {
      commands: {
        bitrouter: {
          resolvedExecutable: string;
          sha256: string;
          sourceGit?: { commit: string; dirty: boolean };
        };
      };
    };
    expect(manifest.commands.bitrouter.resolvedExecutable).toBe(
      await import('node:fs/promises').then(({ realpath }) =>
        realpath(bitrouterBin!),
      ),
    );
    expect(manifest.commands.bitrouter.sha256).toMatch(/^[0-9a-f]{64}$/);
    if (manifest.commands.bitrouter.sourceGit) {
      expect(manifest.commands.bitrouter.sourceGit.commit).toMatch(
        /^[0-9a-f]{40}$/,
      );
    }
    expect(await readFile(path.join(source, 'bitrouter.yaml'), 'utf8')).toBe(
      configBefore,
    );
    expect(await readFile(path.join(source, 'policy-lock.yaml'), 'utf8')).toBe(
      policyBefore,
    );
    await expect(
      access(path.join(source, 'source-must-not-be-used.db')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    for (const caseId of ['eval-01', 'eval-02', 'eval-03', 'eval-04']) {
      await expect(
        access(
          path.join(
            runRoot,
            'baseline',
            'public',
            caseId,
            '.smithers',
            'executions',
          ),
        ),
      ).resolves.toBeUndefined();
      await expect(
        access(
          path.join(
            runRoot,
            'holdout',
            'public',
            caseId,
            '.smithers',
            'executions',
          ),
        ),
      ).resolves.toBeUndefined();
    }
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
    for (const [workspace, label, expectedCount] of [
      ['baseline', 'baseline', 4],
      ['holdout', 'holdout', 4],
    ] as const) {
      const shardDirectory = path.join(
        runRoot,
        workspace,
        'private',
        'case-shards',
        label,
      );
      const shards = (await readdir(shardDirectory)).sort();
      expect(shards).toHaveLength(expectedCount);
      for (const shard of shards) {
        const lines = (await readFile(path.join(shardDirectory, shard), 'utf8'))
          .split(/\r?\n/)
          .filter((line) => line.trim());
        expect(lines).toHaveLength(1);
      }
    }
    for (const index of [1, 2, 3]) {
      const label = `training-001-case-${String(index).padStart(3, '0')}`;
      const shards = await readdir(
        path.join(runRoot, 'training', 'private', 'case-shards', label),
      );
      expect(shards).toHaveLength(1);
      await expect(
        access(
          path.join(
            runRoot,
            'training',
            `${label}-evidence`,
            'run-artifact.json',
          ),
        ),
      ).resolves.toBeUndefined();
    }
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
