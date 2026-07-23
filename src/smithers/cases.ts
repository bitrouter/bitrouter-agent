import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  parseSmithersReport,
  type SmithersEvalReport,
} from './report';

export interface SmithersCase {
  id: string;
  input: Record<string, unknown>;
  expected: unknown;
  annotations: Record<string, unknown>;
}

export interface SmithersCaseShard {
  caseId: string;
  path: string;
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function safeCaseDirectory(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9._-]/g, '_');
  if (!safe || safe === '.' || safe === '..') {
    throw new Error(`unsafe Smithers case id: ${id}`);
  }
  return safe;
}

export function parseSmithersCases(raw: string): SmithersCase[] {
  const rows = raw
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index): SmithersCase => {
      let decoded: unknown;
      try {
        decoded = JSON.parse(line);
      } catch (error) {
        throw new Error(
          `Smithers case line ${index + 1} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const row = object(decoded, `Smithers case line ${index + 1}`);
      if (typeof row.id !== 'string' || !row.id.trim()) {
        throw new Error(
          `Smithers case line ${index + 1} id must be non-empty`,
        );
      }
      return {
        id: row.id,
        input: object(row.input, `Smithers case ${row.id} input`),
        expected: row.expected,
        annotations:
          row.annotations === undefined
            ? {}
            : object(row.annotations, `Smithers case ${row.id} annotations`),
      };
    });

  if (rows.length === 0) throw new Error('Smithers cases file is empty');
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) {
      throw new Error(`duplicate Smithers case id: ${row.id}`);
    }
    safeCaseDirectory(row.id);
    seen.add(row.id);
  }
  return rows;
}

export async function materializeCaseShards(
  casesPath: string,
  directory: string,
): Promise<SmithersCaseShard[]> {
  const cases = parseSmithersCases(await readFile(casesPath, 'utf8'));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const width = Math.max(4, String(cases.length - 1).length);
  const shards: SmithersCaseShard[] = [];
  for (const [index, row] of cases.entries()) {
    const file = path.join(
      directory,
      `${String(index).padStart(width, '0')}-${safeCaseDirectory(row.id)}.jsonl`,
    );
    await writeFile(file, `${JSON.stringify(row)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await chmod(file, 0o600);
    shards.push({ caseId: row.id, path: file });
  }
  return shards;
}

export function combineSmithersReports(
  suiteId: string,
  reports: SmithersEvalReport[],
): SmithersEvalReport {
  if (!reports.length) throw new Error('cannot combine zero Smithers reports');
  const results = reports.flatMap((report) => {
    if (report.suiteId !== suiteId) {
      throw new Error(`report suiteId does not match ${suiteId}`);
    }
    return report.results.map((result) => ({
      ...result,
      metadata: {
        ...result.metadata,
        ...(result.critical ? { critical: true } : {}),
      },
    }));
  });
  const passed = results.filter((result) => result.passed).length;
  return parseSmithersReport(
    JSON.stringify({
      suiteId,
      summary: {
        total: results.length,
        passed,
        failed: results.length - passed,
      },
      results,
    }),
  );
}
