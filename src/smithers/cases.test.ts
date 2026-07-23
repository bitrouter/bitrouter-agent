import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  combineSmithersReports,
  materializeCaseShards,
  parseSmithersCases,
  safeCaseDirectory,
  smithersReportedCaseId,
} from './cases';

const rawCases = [
  JSON.stringify({
    id: 'b/c',
    input: { n: 1 },
    expected: { status: 'finished' },
  }),
  JSON.stringify({
    id: 'a',
    input: { n: 2 },
    expected: { status: 'finished' },
  }),
].join('\n');

describe('Smithers case isolation', () => {
  it('matches Smithers report case-id normalization exactly', () => {
    expect(smithersReportedCaseId('iterative__dvc_1.0.0b6_1.0.0')).toBe(
      'iterative__dvc_1-0-0b6_1-0-0',
    );
    expect(smithersReportedCaseId('  A...B  ')).toBe('a-b');
    expect(smithersReportedCaseId('x'.repeat(40))).toBe(
      'xxxxxxxxxxxxxxxxxxxxxxx-47372a7b',
    );
  });

  it('preserves source order and rejects duplicate case ids', () => {
    expect(parseSmithersCases(`${rawCases}\n`).map((row) => row.id)).toEqual([
      'b/c',
      'a',
    ]);
    expect(() =>
      parseSmithersCases(`${rawCases}\n${rawCases.split('\n')[0]}\n`),
    ).toThrow('duplicate Smithers case id: b/c');
    expect(() =>
      parseSmithersCases(
        [
          JSON.stringify({ id: 'a.b', input: {}, expected: {} }),
          JSON.stringify({ id: 'a-b', input: {}, expected: {} }),
        ].join('\n'),
      ),
    ).toThrow('Smithers report case id collision: a-b');
  });

  it('emits deterministic private one-case shards', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'smithers-cases-'));
    const casesPath = path.join(directory, 'cases.jsonl');
    await writeFile(casesPath, `${rawCases}\n`, { mode: 0o600 });

    const shards = await materializeCaseShards(
      casesPath,
      path.join(directory, 'shards'),
    );

    expect(safeCaseDirectory('b/c')).toBe('b_c');
    expect(shards.map((row) => row.caseId)).toEqual(['b/c', 'a']);
    expect(path.basename(shards[0]!.path)).toBe('0000-b_c.jsonl');
    expect(
      (await readFile(shards[0]!.path, 'utf8')).trim().split('\n'),
    ).toHaveLength(1);
    if (process.platform !== 'win32') {
      expect((await stat(path.dirname(shards[0]!.path))).mode & 0o777).toBe(
        0o700,
      );
      expect((await stat(shards[0]!.path)).mode & 0o777).toBe(0o600);
    }

    await chmod(casesPath, 0o644);
    const second = await materializeCaseShards(
      casesPath,
      path.join(directory, 'second-shards'),
    );
    expect(await readFile(second[0]!.path, 'utf8')).toBe(
      await readFile(shards[0]!.path, 'utf8'),
    );
  });

  it('combines one-case reports without weakening identity invariants', () => {
    const result = combineSmithersReports('suite', [
      {
        suiteId: 'suite',
        summary: { total: 1, passed: 1, failed: 0 },
        results: [
          {
            caseId: 'a',
            runId: 'ra',
            status: 'finished',
            passed: true,
            durationMs: 1,
            critical: false,
            metadata: {},
          },
        ],
      },
      {
        suiteId: 'suite',
        summary: { total: 1, passed: 0, failed: 1 },
        results: [
          {
            caseId: 'b',
            runId: 'rb',
            status: 'finished',
            passed: false,
            durationMs: 2,
            critical: false,
            metadata: {},
          },
        ],
      },
    ]);

    expect(result.summary).toEqual({ total: 2, passed: 1, failed: 1 });
    expect(result.results.map((row) => row.caseId)).toEqual(['a', 'b']);
    expect(() => combineSmithersReports('different', [result])).toThrow(
      'report suiteId does not match different',
    );
    expect(() => combineSmithersReports('suite', [result, result])).toThrow(
      'duplicate caseId: a',
    );
  });
});
