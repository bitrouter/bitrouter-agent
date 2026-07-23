import { createHash } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SMITHERS_COMMIT = '43df9edd4f44c5fc5442bf91f53ddb83ce8c3002';
export const SPLIT_SEED = `smithers@${SMITHERS_COMMIT}|bitrouter-sweevo-mvp-v1|`;
export const ROWS_URL =
  'https://datasets-server.huggingface.co/rows?dataset=Fsoft-AIC/SWE-EVO&config=default&split=test&offset=0&length=100';

export const TRAINING_IDS = [
  'iterative__dvc_2.21.1_2.21.2',
  'iterative__dvc_0.92.0_0.92.1',
  'iterative__dvc_0.30.0_0.30.1',
] as const;

export const EVALUATION_IDS = [
  'iterative__dvc_1.0.0b6_1.0.0',
  'iterative__dvc_1.11.12_1.11.13',
  'iterative__dvc_0.91.2_0.91.3',
  'iterative__dvc_1.6.3_1.6.4',
] as const;

const CURATED_IDS = [...TRAINING_IDS, ...EVALUATION_IDS];
const HIDDEN_FIELDS = [
  'patch',
  'test_patch',
  'FAIL_TO_PASS',
  'PASS_TO_PASS',
] as const;

export interface SweEvoInstance extends Record<string, unknown> {
  instance_id: string;
  repo: string;
  base_commit: string;
  image: string;
  problem_statement: string;
  patch: string;
  test_patch: string;
  FAIL_TO_PASS: string[];
  PASS_TO_PASS: string[];
}

export interface PreparedDataset {
  trainingIds: string[];
  evaluationIds: string[];
  manifestPath: string;
}

interface DatasetManifest {
  schemaVersion: 1;
  source: 'Fsoft-AIC/SWE-EVO';
  sourceUrl: string;
  smithersCommit: string;
  splitSeed: string;
  trainingIds: string[];
  evaluationIds: string[];
  files: Record<string, string>;
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function assertString(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || !value) {
    throw new Error(`${name} must be a non-empty string`);
  }
}

function assertStringArray(
  value: unknown,
  name: string,
): asserts value is string[] {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === 'string')
  ) {
    throw new Error(`${name} must be a string array`);
  }
}

function validateInstance(value: SweEvoInstance): void {
  assertString(value.instance_id, 'instance_id');
  assertString(value.repo, `${value.instance_id}.repo`);
  assertString(value.base_commit, `${value.instance_id}.base_commit`);
  assertString(value.image, `${value.instance_id}.image`);
  assertString(
    value.problem_statement,
    `${value.instance_id}.problem_statement`,
  );
  if (typeof value.patch !== 'string') {
    throw new Error(`${value.instance_id}.patch must be a string`);
  }
  if (typeof value.test_patch !== 'string') {
    throw new Error(`${value.instance_id}.test_patch must be a string`);
  }
  assertStringArray(value.FAIL_TO_PASS, `${value.instance_id}.FAIL_TO_PASS`);
  assertStringArray(value.PASS_TO_PASS, `${value.instance_id}.PASS_TO_PASS`);
}

function expectedOutput(): Record<string, unknown> {
  return {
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
  };
}

function publicCase(instance: SweEvoInstance): Record<string, unknown> {
  const input: Record<string, unknown> = { ...instance };
  for (const field of HIDDEN_FIELDS) delete input[field];
  return {
    id: instance.instance_id,
    input,
    expected: expectedOutput(),
    annotations: { repo: instance.repo },
  };
}

function caseJsonl(
  ids: readonly string[],
  byId: ReadonlyMap<string, SweEvoInstance>,
): string {
  return `${ids.map((id) => JSON.stringify(publicCase(byId.get(id)!))).join('\n')}\n`;
}

async function writePrivate(file: string, contents: string): Promise<void> {
  await writeFile(file, contents, { encoding: 'utf8', mode: 0o600 });
  await chmod(file, 0o600);
}

export function computedSplit(ids: readonly string[]): string[] {
  return [...ids].sort((left, right) => {
    const byHash = sha256(`${SPLIT_SEED}${left}`).localeCompare(
      sha256(`${SPLIT_SEED}${right}`),
    );
    return byHash || left.localeCompare(right);
  });
}

function assertPrecommittedSplit(ids: readonly string[]): void {
  const actual = computedSplit(ids);
  const expected = CURATED_IDS;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `computed split does not match precommitted split: ${actual.join(', ')}`,
    );
  }
}

export async function prepareDataset(
  rows: SweEvoInstance[],
  outputDirectory: string,
): Promise<PreparedDataset> {
  if (rows.length !== CURATED_IDS.length) {
    throw new Error('SWE-EVO input must contain exactly 7 curated rows');
  }
  const byId = new Map<string, SweEvoInstance>();
  for (const row of rows) {
    validateInstance(row);
    if (byId.has(row.instance_id)) {
      throw new Error(`duplicate SWE-EVO instance id: ${row.instance_id}`);
    }
    byId.set(row.instance_id, row);
  }
  const unexpected = [...byId.keys()].filter(
    (id) => !CURATED_IDS.includes(id as (typeof CURATED_IDS)[number]),
  );
  const missing = CURATED_IDS.filter((id) => !byId.has(id));
  if (unexpected.length || missing.length) {
    throw new Error(
      `SWE-EVO input must contain exactly 7 curated rows; missing=${missing.join(',') || 'none'} unexpected=${unexpected.join(',') || 'none'}`,
    );
  }
  assertPrecommittedSplit([...byId.keys()]);

  const root = path.resolve(outputDirectory);
  const privateRoot = path.join(root, 'private');
  const instancesRoot = path.join(privateRoot, 'instances');
  const goldRoot = path.join(privateRoot, 'gold');
  for (const directory of [root, privateRoot, instancesRoot, goldRoot]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
  }

  const files = new Map<string, string>();
  const writeTracked = async (relative: string, contents: string) => {
    const file = path.join(root, relative);
    await writePrivate(file, contents);
    files.set(relative, sha256(contents));
  };
  await writeTracked('training.cases.jsonl', caseJsonl(TRAINING_IDS, byId));
  await writeTracked('evaluation.cases.jsonl', caseJsonl(EVALUATION_IDS, byId));
  for (const id of CURATED_IDS) {
    const row = byId.get(id)!;
    await writeTracked(
      path.posix.join('private', 'instances', `${id}.json`),
      `${JSON.stringify(row, null, 2)}\n`,
    );
    await writeTracked(
      path.posix.join('private', 'gold', `${id}.patch`),
      row.patch,
    );
  }

  const manifestPath = path.join(root, 'dataset-manifest.json');
  const manifest: DatasetManifest = {
    schemaVersion: 1,
    source: 'Fsoft-AIC/SWE-EVO',
    sourceUrl: ROWS_URL,
    smithersCommit: SMITHERS_COMMIT,
    splitSeed: SPLIT_SEED,
    trainingIds: [...TRAINING_IDS],
    evaluationIds: [...EVALUATION_IDS],
    files: Object.fromEntries(
      [...files.entries()].sort(([left], [right]) => left.localeCompare(right)),
    ),
  };
  await writePrivate(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return {
    trainingIds: [...TRAINING_IDS],
    evaluationIds: [...EVALUATION_IDS],
    manifestPath,
  };
}

async function fetchCuratedRows(): Promise<SweEvoInstance[]> {
  const response = await fetch(ROWS_URL);
  if (!response.ok) {
    throw new Error(
      `Hugging Face rows fetch failed: ${response.status} ${response.statusText}`,
    );
  }
  const payload = (await response.json()) as {
    rows?: Array<{ row?: SweEvoInstance }>;
  };
  if (!Array.isArray(payload.rows)) {
    throw new Error('Hugging Face response is missing rows');
  }
  const wanted = new Set<string>(CURATED_IDS);
  return payload.rows
    .map((entry) => entry.row)
    .filter((row): row is SweEvoInstance =>
      Boolean(row && wanted.has(row.instance_id)),
    );
}

function outputArgument(argv: string[]): string {
  const index = argv.indexOf('--out');
  const output = index >= 0 ? argv[index + 1] : undefined;
  if (!output || argv.length !== 2) {
    throw new Error('usage: prepare-dataset.ts --out <directory>');
  }
  return output;
}

async function main(): Promise<void> {
  const output = outputArgument(process.argv.slice(2));
  const result = await prepareDataset(await fetchCuratedRows(), output);
  process.stdout.write(
    `Prepared ${result.trainingIds.length} training and ${result.evaluationIds.length} evaluation cases at ${path.resolve(output)}\n`,
  );
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
