import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  evaluateCandidate,
  phaseMetrics,
  type CandidateEvaluation,
  type CandidateThresholds,
  type SmithersPhaseMetrics,
} from './metrics';
import {
  selectCostWeightedExplorationTarget,
  type SmithersCostPolicy,
} from './cost';
import { runProcess, type ProcessOptions, type ProcessResult } from './process';
import {
  outcomesJsonl,
  parseSmithersReport,
  type SmithersEvalReport,
} from './report';
import { prepareSmithersWorkspace, type SmithersWorkspace } from './workspace';

export interface SmithersOptimizeConfig {
  workflow: string;
  evaluationCases: string;
  trainingCases?: string;
  suite: string;
  outDir: string;
  bitrouterConfig: string;
  bitrouterBin: string;
  smithersBin: string;
  smithersArgs?: string[];
  requestKey?: string;
  maxTrainingEpisodes?: number;
  basePort?: number;
  minEvaluationCases?: number;
  maxEvaluationCases?: number;
  processTimeoutMs?: number;
  thresholds?: Partial<CandidateThresholds>;
  costPolicy?: SmithersCostPolicy;
}

export const DEFAULT_SMITHERS_COST_POLICY: SmithersCostPolicy = {
  strong: {
    route: 'openai-codex:gpt-5.6-sol',
    providerId: 'openai-codex',
    modelId: 'gpt-5.6-sol',
    rates: {
      uncachedInput: 5,
      cacheRead: 0.5,
      cacheWrite: 5,
      output: 30,
    },
  },
  economy: {
    route: 'bitrouter:moonshotai/kimi-k2.7-code',
    providerId: 'bitrouter',
    modelId: 'moonshotai/kimi-k2.7-code',
  },
};

export interface SmithersOptimizationReport {
  schemaVersion: 1;
  suite: string;
  evaluationCases: number;
  explorationTarget: string;
  trainingEpisodes: number;
  baseline: SmithersPhaseMetrics;
  candidate: SmithersPhaseMetrics;
  evaluation: CandidateEvaluation;
  candidatePolicy: {
    path: string;
    sha256: string;
    bitrouterDigest?: string;
    deterministic: true;
  };
}

export interface SmithersOptimizeResult {
  accepted: boolean;
  artifacts: string[];
  report: SmithersOptimizationReport;
}

export interface PhaseEvidence {
  report: SmithersEvalReport;
  tracesPath: string;
  decisionsPath: string;
  usagePath: string;
}

interface PhaseResult extends PhaseEvidence {
  usageJsonl: string;
  outcomesPath: string;
  evidenceBundlePath: string;
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function decisionRows(raw: string): Record<string, unknown>[] {
  const lines = raw.split(/\r?\n/).filter((line) => line.trim());
  return lines.map((line, index) => {
    try {
      return object(JSON.parse(line), `policy decision line ${index + 1}`);
    } catch (error) {
      throw new Error(
        `policy decision line ${index + 1} is invalid: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
}

export function selectExplorationTarget(decisionsJsonl: string): string {
  const counts = new Map<string, number>();
  for (const row of decisionRows(decisionsJsonl)) {
    if (row.pinned === true) continue;
    const staticallyEligible =
      typeof row.static_tier === 'string' &&
      row.static_tier === row.selected_tier;
    if (row.request_qualified !== true && !staticallyEligible) continue;
    if (typeof row.request_key !== 'string' || !row.request_key.trim())
      continue;
    const key = row.request_key.trim();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const ranked = [...counts].sort(
    ([keyA, countA], [keyB, countB]) =>
      countB - countA || (keyA < keyB ? -1 : keyA > keyB ? 1 : 0),
  );
  if (!ranked[0]) {
    throw new Error(
      'baseline produced no qualified, unpinned request key to optimize',
    );
  }
  return ranked[0][0];
}

function evaluationIdentity(report: SmithersEvalReport): string[] {
  return report.results
    .map(
      (result) =>
        `${result.caseId}\0${result.critical ? 'critical' : 'normal'}`,
    )
    .sort();
}

export function assertComparableEvaluationSet(
  baseline: SmithersEvalReport,
  candidate: SmithersEvalReport,
  minimum = 20,
  maximum = 30,
): void {
  if (baseline.summary.total < minimum || baseline.summary.total > maximum) {
    throw new Error(
      `evaluation set must contain between ${minimum} and ${maximum} cases; got ${baseline.summary.total}`,
    );
  }
  if (
    JSON.stringify(evaluationIdentity(baseline)) !==
    JSON.stringify(evaluationIdentity(candidate))
  ) {
    throw new Error(
      'baseline and candidate case identity/critical metadata differ',
    );
  }
}

async function checked(
  label: string,
  executable: string,
  args: readonly string[],
  options: ProcessOptions,
  allowedExitCodes: readonly number[] = [0],
): Promise<ProcessResult> {
  const result = await runProcess(executable, args, options);
  if (result.timedOut) throw new Error(`${label} timed out`);
  if (result.exitCode === null || !allowedExitCodes.includes(result.exitCode)) {
    const details = result.stderr.trim() || result.stdout.trim();
    throw new Error(
      `${label} failed with exit ${String(result.exitCode)}${details ? `: ${details}` : ''}`,
    );
  }
  return result;
}

async function writePrivateFile(file: string, contents: string): Promise<void> {
  await writeFile(file, contents, { encoding: 'utf8', mode: 0o600 });
  await chmod(file, 0o600);
}

async function waitForDaemon(baseUrl: string): Promise<void> {
  const health = `${baseUrl.replace(/\/v1\/?$/, '')}/health`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(health, {
        signal: AbortSignal.timeout(750),
      });
      if (response.ok) return;
    } catch {
      // Startup races are expected; retry until the bounded deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`BitRouter daemon did not become healthy at ${health}`);
}

async function stopDaemon(
  config: SmithersOptimizeConfig,
  workspace: SmithersWorkspace,
): Promise<void> {
  await checked(
    'stop BitRouter daemon',
    config.bitrouterBin,
    ['stop', '--config', workspace.configPath],
    { timeoutMs: config.processTimeoutMs ?? 120_000 },
  );
}

async function exportUsage(
  config: SmithersOptimizeConfig,
  workspace: SmithersWorkspace,
  output: string,
  since: Date,
): Promise<string> {
  await checked(
    'BitRouter metering export',
    config.bitrouterBin,
    [
      'workflow-state',
      'metering-usage',
      '--database-url',
      `sqlite://${workspace.databasePath}`,
      '--output',
      output,
      '--since',
      new Date(since.getTime() - 2_000).toISOString(),
      '--until',
      new Date(Date.now() + 2_000).toISOString(),
    ],
    { timeoutMs: config.processTimeoutMs ?? 120_000 },
  );
  return readFile(output, 'utf8');
}

async function runPhase(
  config: SmithersOptimizeConfig,
  workspace: SmithersWorkspace,
  phase: 'baseline' | 'training' | 'holdout',
  casesPath: string,
  runLabel: string,
  explorationTarget?: string,
): Promise<PhaseResult> {
  const tracesPath = path.join(workspace.directory, `${runLabel}-traces.jsonl`);
  const decisionsPath = path.join(
    workspace.directory,
    `${runLabel}-decisions.jsonl`,
  );
  const reportPath = path.join(workspace.directory, `${runLabel}-report.json`);
  const usagePath = path.join(workspace.directory, `${runLabel}-usage.jsonl`);
  const startedAt = new Date();
  const daemonEnv: NodeJS.ProcessEnv = {
    ...process.env,
    BITROUTER_POLICY_DECISION_JSONL: decisionsPath,
    BITROUTER_WORKFLOW_TRACE_HARNESS: 'smithers',
    BITROUTER_WORKFLOW_TRACE_JSONL: tracesPath,
  };
  await checked(
    `start BitRouter for ${phase}`,
    config.bitrouterBin,
    ['start', '--config', workspace.configPath],
    {
      env: daemonEnv,
      timeoutMs: config.processTimeoutMs ?? 120_000,
    },
  );
  try {
    await waitForDaemon(workspace.baseUrl);
    const smithersEnv: NodeJS.ProcessEnv = {
      ...process.env,
      BITROUTER_BASE_URL: workspace.baseUrl,
      BITROUTER_BENCHMARK_RUN_ID: `${config.suite}:${runLabel}`,
      BITROUTER_POLICY_PHASE: phase,
      SMITHERS_DB_PATH: path.join(workspace.directory, 'smithers.db'),
      ...(phase === 'training' && explorationTarget
        ? { BITROUTER_EXPLORATION_TARGET: explorationTarget }
        : {}),
    };
    await checked(
      `Smithers ${phase} evaluation`,
      config.smithersBin,
      [
        ...(config.smithersArgs ?? []),
        'eval',
        config.workflow,
        '--cases',
        casesPath,
        '--suite',
        config.suite,
        '--run-label',
        runLabel,
        '--report',
        reportPath,
        '--force',
      ],
      {
        cwd: workspace.directory,
        env: smithersEnv,
        timeoutMs: config.processTimeoutMs ?? 1_800_000,
      },
      [0, 1],
    );
  } finally {
    await stopDaemon(config, workspace);
  }
  const report = parseSmithersReport(await readFile(reportPath, 'utf8'));
  const usageJsonl = await exportUsage(config, workspace, usagePath, startedAt);
  const phaseEvidence = { report, tracesPath, decisionsPath, usagePath };
  const evidence = await validatePhaseEvidence(
    config,
    workspace,
    phaseEvidence,
    runLabel,
  );
  return { ...phaseEvidence, ...evidence, usageJsonl };
}

export async function validatePhaseEvidence(
  config: Pick<
    SmithersOptimizeConfig,
    'bitrouterBin' | 'processTimeoutMs' | 'suite'
  >,
  workspace: Pick<SmithersWorkspace, 'directory'>,
  phase: PhaseEvidence,
  runLabel: string,
): Promise<{ outcomesPath: string; evidenceBundlePath: string }> {
  const outcomesPath = path.join(
    workspace.directory,
    `${runLabel}-outcomes.jsonl`,
  );
  const evidenceBundlePath = path.join(
    workspace.directory,
    `${runLabel}-evidence`,
  );
  await writePrivateFile(outcomesPath, outcomesJsonl(phase.report));
  await checked(
    `BitRouter ${runLabel} evidence validation`,
    config.bitrouterBin,
    [
      'workflow-state',
      'bundle',
      '--run-label',
      `${config.suite}:${runLabel}`,
      '--traces',
      phase.tracesPath,
      '--cloud-usage',
      phase.usagePath,
      '--outcomes',
      outcomesPath,
      '--policy-decisions',
      phase.decisionsPath,
      '--output-dir',
      evidenceBundlePath,
    ],
    { timeoutMs: config.processTimeoutMs ?? 120_000 },
  );
  return { outcomesPath, evidenceBundlePath };
}

async function applyTrainingReward(
  config: SmithersOptimizeConfig,
  workspace: SmithersWorkspace,
  phase: PhaseResult,
  episode: number,
): Promise<void> {
  await checked(
    `BitRouter reward feedback episode ${episode}`,
    config.bitrouterBin,
    [
      'workflow-state',
      'apply-reward-feedback',
      '--database-url',
      `sqlite://${workspace.databasePath}`,
      '--traces',
      phase.tracesPath,
      '--cloud-usage',
      phase.usagePath,
      '--outcomes',
      phase.outcomesPath,
      '--policy-decisions',
      phase.decisionsPath,
    ],
    { timeoutMs: config.processTimeoutMs ?? 120_000 },
  );
}

function digest(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

async function exportCandidate(
  config: SmithersOptimizeConfig,
  workspace: SmithersWorkspace,
  output: string,
): Promise<{ raw: string; routerDigest?: string }> {
  const result = await checked(
    'BitRouter frozen candidate export',
    config.bitrouterBin,
    [
      'policy',
      'evolve',
      '--config',
      workspace.configPath,
      '--output',
      output,
      '--freeze',
    ],
    { timeoutMs: config.processTimeoutMs ?? 120_000 },
  );
  let routerDigest: string | undefined;
  try {
    const emitted = object(
      JSON.parse(result.stdout),
      'BitRouter policy report',
    );
    if (typeof emitted.digest === 'string') routerDigest = emitted.digest;
  } catch {
    // The byte comparison below is authoritative across output modes.
  }
  return { raw: await readFile(output, 'utf8'), routerDigest };
}

async function createRunRoot(runRoot: string): Promise<void> {
  await mkdir(path.dirname(runRoot), { recursive: true });
  try {
    await mkdir(runRoot, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(
        `refusing to reuse existing Smithers optimization run directory: ${runRoot}`,
      );
    }
    throw error;
  }
}

/**
 * Supervise a complete baseline → reward training → frozen candidate → holdout
 * run. The active source config and policy are read-only throughout.
 */
export async function runSmithersOptimization(
  config: SmithersOptimizeConfig,
): Promise<SmithersOptimizeResult> {
  const episodes = config.maxTrainingEpisodes ?? 1;
  const basePort = config.basePort ?? 43_560;
  if (!Number.isInteger(episodes) || episodes < 1) {
    throw new Error('maxTrainingEpisodes must be a positive integer');
  }
  if (!Number.isInteger(basePort) || basePort < 1 || basePort > 65_533) {
    throw new Error('basePort must leave room for three valid ports');
  }
  const runRoot = path.join(
    path.resolve(config.outDir),
    'smithers-optimization',
  );
  await createRunRoot(runRoot);

  const baselineWorkspace = await prepareSmithersWorkspace({
    sourceConfig: config.bitrouterConfig,
    directory: path.join(runRoot, 'baseline'),
    port: basePort,
    exploreEnabled: false,
  });
  const baseline = await runPhase(
    config,
    baselineWorkspace,
    'baseline',
    config.evaluationCases,
    'baseline',
  );
  const target =
    config.requestKey?.trim() ||
    selectCostWeightedExplorationTarget(
      await readFile(baseline.decisionsPath, 'utf8'),
      baseline.usageJsonl,
      config.costPolicy ?? DEFAULT_SMITHERS_COST_POLICY,
    ).requestKey;

  const trainingWorkspace = await prepareSmithersWorkspace({
    sourceConfig: config.bitrouterConfig,
    directory: path.join(runRoot, 'training'),
    port: basePort + 1,
    exploreEnabled: true,
  });
  for (let episode = 1; episode <= episodes; episode += 1) {
    const label = `training-${String(episode).padStart(3, '0')}`;
    const training = await runPhase(
      config,
      trainingWorkspace,
      'training',
      config.trainingCases ?? config.evaluationCases,
      label,
      target,
    );
    await applyTrainingReward(config, trainingWorkspace, training, episode);
  }

  const candidatePath = path.join(runRoot, 'policy-candidate.yaml');
  const duplicatePath = path.join(runRoot, 'policy-candidate-repeat.yaml');
  const firstExport = await exportCandidate(
    config,
    trainingWorkspace,
    candidatePath,
  );
  const secondExport = await exportCandidate(
    config,
    trainingWorkspace,
    duplicatePath,
  );
  if (firstExport.raw !== secondExport.raw) {
    throw new Error('BitRouter candidate export is not byte deterministic');
  }

  const holdoutWorkspace = await prepareSmithersWorkspace({
    sourceConfig: config.bitrouterConfig,
    policySource: candidatePath,
    directory: path.join(runRoot, 'holdout'),
    port: basePort + 2,
  });
  const holdout = await runPhase(
    config,
    holdoutWorkspace,
    'holdout',
    config.evaluationCases,
    'holdout',
  );
  assertComparableEvaluationSet(
    baseline.report,
    holdout.report,
    config.minEvaluationCases ?? 20,
    config.maxEvaluationCases ?? 30,
  );
  const baselineMetrics = phaseMetrics(
    baseline.report,
    baseline.usageJsonl,
    config.costPolicy ?? DEFAULT_SMITHERS_COST_POLICY,
  );
  const candidateMetrics = phaseMetrics(
    holdout.report,
    holdout.usageJsonl,
    config.costPolicy ?? DEFAULT_SMITHERS_COST_POLICY,
  );
  const evaluation = evaluateCandidate(
    baselineMetrics,
    candidateMetrics,
    config.thresholds,
  );
  const report: SmithersOptimizationReport = {
    schemaVersion: 1,
    suite: config.suite,
    evaluationCases: baseline.report.summary.total,
    explorationTarget: target,
    trainingEpisodes: episodes,
    baseline: baselineMetrics,
    candidate: candidateMetrics,
    evaluation,
    candidatePolicy: {
      path: candidatePath,
      sha256: digest(firstExport.raw),
      ...(firstExport.routerDigest
        ? { bitrouterDigest: firstExport.routerDigest }
        : {}),
      deterministic: true,
    },
  };
  const reportPath = path.join(runRoot, 'optimization-report.json');
  await writePrivateFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return {
    accepted: evaluation.accepted,
    artifacts: [candidatePath, reportPath],
    report,
  };
}
