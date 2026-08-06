import { mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EVALUATION_IDS,
  prepareDataset,
  TRAINING_IDS,
  type SweEvoInstance,
} from './prepare-dataset';

const IDS = [...TRAINING_IDS, ...EVALUATION_IDS] as const;

function sevenFixtureRows(): SweEvoInstance[] {
  return [...IDS].reverse().map((instanceId, index) => ({
    instance_id: instanceId,
    repo: 'iterative/dvc',
    base_commit: `commit-${index}`,
    image: `swe-evo/${index}:latest`,
    problem_statement: `release specification ${index}`,
    start_version: `start-${index}`,
    end_version: `end-${index}`,
    test_cmds: 'pytest -q',
    log_parser: 'pytest',
    patch: `diff --git a/source-${index}.py b/source-${index}.py\n`,
    test_patch: `diff --git a/test-${index}.py b/test-${index}.py\n`,
    FAIL_TO_PASS: [`test_failing_${index}`],
    PASS_TO_PASS: [`test_passing_${index}`],
  }));
}

describe('SWE-EVO dataset preparation', () => {
  it('materializes the precommitted 3/4 split without hidden fields', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'sweevo-data-'));
    const result = await prepareDataset(sevenFixtureRows(), out);

    expect(result.trainingIds).toEqual([
      'iterative__dvc_2.21.1_2.21.2',
      'iterative__dvc_0.92.0_0.92.1',
      'iterative__dvc_0.30.0_0.30.1',
    ]);
    expect(result.evaluationIds).toEqual([
      'iterative__dvc_1.0.0b6_1.0.0',
      'iterative__dvc_1.11.12_1.11.13',
      'iterative__dvc_0.91.2_0.91.3',
      'iterative__dvc_1.6.3_1.6.4',
    ]);

    for (const file of ['training.cases.jsonl', 'evaluation.cases.jsonl']) {
      const publicCases = await readFile(path.join(out, file), 'utf8');
      expect(publicCases).not.toContain('test_patch');
      expect(publicCases).not.toContain('FAIL_TO_PASS');
      expect(publicCases).not.toContain('PASS_TO_PASS');
      expect(publicCases).not.toContain('"patch"');
      expect(publicCases).toContain('"resolved":1');
      expect(publicCases).toContain('"all_p2p_pass":true');
      const firstCase = JSON.parse(publicCases.trim().split('\n')[0]!);
      expect(firstCase.expected).toEqual({
        status: 'finished',
        outputContains: {
          score: [
            {
              resolved: 1,
              all_p2p_pass: true,
              candidate_applied: true,
              testpatch_applied: true,
              timed_out: false,
            },
          ],
        },
      });
    }

    expect(await readdir(path.join(out, 'private', 'instances'))).toHaveLength(
      7,
    );
    expect(await readdir(path.join(out, 'private', 'gold'))).toHaveLength(7);
    const privateRow = await readFile(
      path.join(out, 'private', 'instances', `${IDS[0]}.json`),
      'utf8',
    );
    expect(privateRow).toContain('"test_patch"');
    expect(privateRow).toContain('"FAIL_TO_PASS"');
    expect(
      await readFile(
        path.join(out, 'private', 'gold', `${IDS[0]}.patch`),
        'utf8',
      ),
    ).toContain('diff --git');
    expect(
      JSON.parse(await readFile(result.manifestPath, 'utf8')),
    ).toMatchObject({
      schemaVersion: 1,
      source: 'Fsoft-AIC/SWE-EVO',
      smithersCommit: '43df9edd4f44c5fc5442bf91f53ddb83ce8c3002',
      splitSeed: expect.any(String),
    });
    if (process.platform !== 'win32') {
      expect((await stat(path.join(out, 'private'))).mode & 0o777).toBe(0o700);
      expect((await stat(result.manifestPath)).mode & 0o777).toBe(0o600);
    }
  });

  it('rejects missing, duplicate, or unexpected curated rows', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'sweevo-invalid-'));
    await expect(
      prepareDataset(sevenFixtureRows().slice(1), out),
    ).rejects.toThrow('exactly 7 curated rows');
    const duplicate = sevenFixtureRows();
    duplicate[1] = duplicate[0]!;
    await expect(prepareDataset(duplicate, out)).rejects.toThrow(
      'duplicate SWE-EVO instance id',
    );
  });
});
