import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { excludeSmithersRuntimeFromGit } from './operational-files';

export interface PublicInstance extends Record<string, unknown> {
  instance_id: string;
  repo: string;
  base_commit: string;
  image: string;
  problem_statement: string;
  start_version?: string;
  end_version?: string;
}

export interface PrivateInstance extends PublicInstance {
  patch: string;
  test_patch: string;
  test_cmds: string;
  log_parser: string;
  FAIL_TO_PASS: string[];
  PASS_TO_PASS: string[];
}

export interface ScoreResult {
  instance_id: string;
  repo: string;
  image: string;
  log_parser: string;
  test_cmds: string;
  resolved: number;
  fix_rate: number;
  f2p_total: number;
  f2p_passed: number;
  p2p_total: number;
  p2p_passed: number;
  all_p2p_pass: boolean;
  candidate_applied: boolean;
  testpatch_applied: boolean;
  timed_out: boolean;
  duration_s: number;
  f2p_status: Record<string, string>;
  p2p_failures: Record<string, string>;
  parsed_test_count: number;
}

interface OfficialHarness {
  prepareRepo(instance: PublicInstance): {
    workdir: string;
    baseCommit: string;
    headLine: string;
  };
  captureDiff(instance: PublicInstance): {
    patch: string;
    changedFiles: number;
    insertions: number;
    deletions: number;
  };
  scoreCandidate(
    instance: PrivateInstance,
    patch: string,
    timeoutS?: number,
  ): ScoreResult;
  workdirFor(instanceId: string): string;
}

interface OfficialPrompts {
  implementPrompt(instance: PublicInstance): string;
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} must be set`);
  return path.resolve(value);
}

function safeInstanceId(instanceId: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(instanceId)) {
    throw new Error(`unsafe SWE-EVO instance id: ${instanceId}`);
  }
  return instanceId;
}

const smithersRoot = requiredEnvironment('BITROUTER_SMITHERS_ROOT');
const officialWorkflowRoot = path.join(
  smithersRoot,
  'examples',
  'swe-evo',
  'workflow',
);
const officialHarness = (await import(
  pathToFileURL(path.join(officialWorkflowRoot, 'harness.ts')).href
)) as OfficialHarness;
const officialPrompts = (await import(
  pathToFileURL(path.join(officialWorkflowRoot, 'prompts.ts')).href
)) as OfficialPrompts;

/** Call the pinned Smithers repo materializer with only public instance data. */
export function prepareRepo(instance: PublicInstance) {
  const prepared = officialHarness.prepareRepo(instance);
  excludeSmithersRuntimeFromGit(prepared.workdir);
  return prepared;
}

/** Capture the agent's current checkout through the pinned official helper. */
export function captureDiff(instance: PublicInstance) {
  return officialHarness.captureDiff(instance);
}

export function workdirFor(instanceId: string): string {
  return officialHarness.workdirFor(safeInstanceId(instanceId));
}

/** Build the official fairness prompt; hidden instance fields are never passed. */
export function implementPrompt(instance: PublicInstance): string {
  return officialPrompts.implementPrompt(instance);
}

export function loadPrivateInstance(instanceId: string): PrivateInstance {
  const privateRoot = requiredEnvironment('BITROUTER_SWEEVO_PRIVATE_DIR');
  const file = path.join(
    privateRoot,
    'instances',
    `${safeInstanceId(instanceId)}.json`,
  );
  const value = JSON.parse(readFileSync(file, 'utf8')) as PrivateInstance;
  if (value.instance_id !== instanceId) {
    throw new Error(`private SWE-EVO row id does not match ${instanceId}`);
  }
  return value;
}

/** Score with the official harness after loading hidden data from private storage. */
export function scoreCandidate(
  instanceId: string,
  patch: string,
  timeoutS = Number(process.env.SWEEVO_SCORE_TIMEOUT_S ?? 1800),
): ScoreResult {
  if (!Number.isSafeInteger(timeoutS) || timeoutS < 1) {
    throw new Error('SWE-EVO score timeout must be a positive integer');
  }
  return officialHarness.scoreCandidate(
    loadPrivateInstance(instanceId),
    patch,
    timeoutS,
  );
}

export function toScoreRow(result: ScoreResult) {
  return {
    instance_id: result.instance_id,
    repo: result.repo,
    image: result.image,
    log_parser: result.log_parser,
    test_cmds: result.test_cmds,
    resolved: result.resolved,
    fix_rate_pct: Math.round(result.fix_rate * 100),
    f2p_total: result.f2p_total,
    f2p_passed: result.f2p_passed,
    p2p_total: result.p2p_total,
    p2p_passed: result.p2p_passed,
    all_p2p_pass: result.all_p2p_pass,
    candidate_applied: result.candidate_applied,
    testpatch_applied: result.testpatch_applied,
    timed_out: result.timed_out,
    duration_s: Math.round(result.duration_s),
    parsed_test_count: result.parsed_test_count,
    f2p_status: result.f2p_status,
    p2p_failures: result.p2p_failures,
  };
}
