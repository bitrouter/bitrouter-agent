import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  combineSmithersReports,
  materializeCaseShards,
  parseSmithersCases,
  smithersReportedCaseId,
} from './cases';
import { CloudBudget, type CloudBudgetSnapshot } from './budget';
import {
  validateFrozenCandidate,
  type FrozenCandidateValidation,
} from './candidate';
import {
  readCloudBalance,
  waitForCloudBalanceReconciliation,
  type CloudBalanceReconciliation,
} from './cloud';
import {
  evaluateCandidate,
  phaseMetrics,
  type CandidateEvaluation,
  type CandidateThresholds,
  type SmithersPhaseMetrics,
} from './metrics';
import {
  DEFAULT_SMITHERS_COST_POLICY,
  economyReconciliationPriceOverrides,
  parseMeteringUsage,
  pendingEconomyRequestIds,
  selectCostWeightedExplorationTarget,
  strongUsagePriceOverride,
  summarizeUsage,
  type SmithersCostPolicy,
} from './cost';
import { renderSmithersOptimizationMarkdown } from './markdown';
import {
  scanArtifactTreeForSecrets,
  writeExperimentManifest,
} from './provenance';
import { runProcess, type ProcessOptions, type ProcessResult } from './process';
import {
  outcomesJsonl,
  parseSmithersReport,
  type SmithersEvalReport,
} from './report';
import {
  prepareCaseRoot,
  prepareSmithersWorkspace,
  type SmithersWorkspace,
} from './workspace';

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
  privateDataSource?: string;
  provenancePaths?: string[];
  cloudBudgetMicroUsd?: number;
  cloudCaseBoundMicroUsd?: number;
  cloudCredentialsFile?: string;
}

export interface SmithersOptimizationReport {
  schemaVersion: 2;
  accepted: boolean;
  acceptanceFailures: string[];
  suite: string;
  routes: { strong: string; economy: string };
  evaluationCases: number;
  trainingCases: number;
  explorationTargetSelection: {
    strategy: 'explicit' | 'normalized_spend';
    requestKey: string;
    normalizedSpendMicroUsd: number;
  };
  trainingEpisodes: number;
  baseline: SmithersPhaseMetrics;
  candidate: SmithersPhaseMetrics;
  evaluation: CandidateEvaluation;
  budget: CloudBudgetSnapshot;
  cloudBalance?: CloudBalanceReconciliation;
  candidatePolicy: FrozenCandidateValidation & {
    path: string;
    bitrouterDigest?: string;
    deterministic: true;
  };
  provenance: { manifestPath: string };
  caveats: string[];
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

function jsonlObjects(raw: string, name: string): Record<string, unknown>[] {
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => {
      let decoded: unknown;
      try {
        decoded = JSON.parse(line);
      } catch (error) {
        throw new Error(
          `${name} line ${index + 1} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return object(decoded, `${name} line ${index + 1}`);
    });
}

/** Project a cumulative DB export onto the exact current trace request set. */
export function filterUsageForTraces(
  usageRaw: string,
  tracesRaw: string,
): string {
  const traces = jsonlObjects(tracesRaw, 'workflow trace');
  const traceIds: string[] = [];
  const seenTraceIds = new Set<string>();
  for (const [index, trace] of traces.entries()) {
    if (typeof trace.id !== 'string' || !trace.id.trim()) {
      throw new Error(`workflow trace line ${index + 1} id must be non-empty`);
    }
    if (seenTraceIds.has(trace.id)) {
      throw new Error(`duplicate workflow trace request id: ${trace.id}`);
    }
    seenTraceIds.add(trace.id);
    traceIds.push(trace.id);
  }
  if (!traceIds.length) throw new Error('workflow traces are empty');

  const usageById = new Map<string, Record<string, unknown>>();
  for (const [index, usage] of jsonlObjects(
    usageRaw,
    'metering usage',
  ).entries()) {
    if (typeof usage.request_id !== 'string' || !usage.request_id.trim()) {
      throw new Error(
        `metering usage line ${index + 1} request_id must be non-empty`,
      );
    }
    if (usageById.has(usage.request_id)) {
      throw new Error(`duplicate metering request id: ${usage.request_id}`);
    }
    usageById.set(usage.request_id, usage);
  }

  const missing = traceIds.filter((requestId) => !usageById.has(requestId));
  if (missing.length) {
    throw new Error(
      `trace request ids missing metering usage: ${missing.join(',')}`,
    );
  }
  return (
    traceIds
      .map((requestId) => JSON.stringify(usageById.get(requestId)))
      .join('\n') + (traceIds.length ? '\n' : '')
  );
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
  costPolicy: SmithersCostPolicy,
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
      '--impute-price',
      strongUsagePriceOverride(costPolicy),
    ],
    { timeoutMs: config.processTimeoutMs ?? 120_000 },
  );
  return readFile(output, 'utf8');
}

function defaultCloudCredentialsFile(): string {
  const dataRoot = process.env.XDG_DATA_HOME?.trim()
    ? path.resolve(process.env.XDG_DATA_HOME)
    : path.join(os.homedir(), '.local', 'share');
  return path.join(dataRoot, 'bitrouter', 'account-credentials.json');
}

async function reconcileEconomyUsage(
  config: SmithersOptimizeConfig,
  workspace: SmithersWorkspace,
  usageRaw: string,
  usagePath: string,
  since: Date,
  costPolicy: SmithersCostPolicy,
): Promise<string> {
  if (costPolicy.economy.authoritativeCloud === false) return usageRaw;
  const requestIds = pendingEconomyRequestIds(usageRaw, costPolicy);
  if (!requestIds.length) return usageRaw;
  await checked(
    'BitRouter economy metering reconciliation',
    config.bitrouterBin,
    [
      'workflow-state',
      'reconcile-metering',
      '--database-url',
      `sqlite://${workspace.databasePath}`,
      '--credentials-file',
      path.resolve(
        config.cloudCredentialsFile ?? defaultCloudCredentialsFile(),
      ),
      ...economyReconciliationPriceOverrides(costPolicy).flatMap((price) => [
        '--price',
        price,
      ]),
      ...requestIds.flatMap((requestId) => ['--request-id', requestId]),
    ],
    { timeoutMs: config.processTimeoutMs ?? 120_000 },
  );
  return exportUsage(config, workspace, usagePath, since, costPolicy);
}

async function runPhase(
  config: SmithersOptimizeConfig,
  workspace: SmithersWorkspace,
  phase: 'baseline' | 'training' | 'holdout',
  casesPath: string,
  runLabel: string,
  budget: CloudBudget,
  costPolicy: SmithersCostPolicy,
  explorationTarget?: string,
): Promise<PhaseResult> {
  const tracesPath = path.join(workspace.directory, `${runLabel}-traces.jsonl`);
  const decisionsPath = path.join(
    workspace.directory,
    `${runLabel}-decisions.jsonl`,
  );
  const reportPath = path.join(workspace.directory, `${runLabel}-report.json`);
  const usagePath = path.join(workspace.directory, `${runLabel}-usage.jsonl`);
  const shards = await materializeCaseShards(
    casesPath,
    path.join(workspace.shardsRoot, runLabel),
  );
  const reports: SmithersEvalReport[] = [];
  const startedAt = new Date();
  const projectUsage = async (usageJsonl: string): Promise<string> => {
    const projected = filterUsageForTraces(
      usageJsonl,
      await readFile(tracesPath, 'utf8'),
    );
    await writePrivateFile(usagePath, projected);
    return projected;
  };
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
      SWEEVO_WORKROOT: workspace.publicRoot,
      BITROUTER_SWEEVO_PRIVATE_DIR: workspace.privateRoot,
      ...(phase === 'training' && explorationTarget
        ? { BITROUTER_EXPLORATION_TARGET: explorationTarget }
        : {}),
    };
    for (const [index, shard] of shards.entries()) {
      budget.assertMayStartCase(shard.caseId);
      const caseRoot = await prepareCaseRoot(workspace, shard.caseId);
      const caseReportPath = path.join(
        workspace.directory,
        `${runLabel}-${String(index + 1).padStart(3, '0')}-report.json`,
      );
      await checked(
        `Smithers ${phase} case ${shard.caseId}`,
        config.smithersBin,
        [
          ...(config.smithersArgs ?? []),
          'eval',
          config.workflow,
          '--cases',
          shard.path,
          '--root',
          caseRoot,
          '--suite',
          config.suite,
          '--run-label',
          `${runLabel}-${String(index + 1).padStart(3, '0')}`,
          '--report',
          caseReportPath,
          '--force',
        ],
        {
          cwd: workspace.directory,
          env: smithersEnv,
          timeoutMs: config.processTimeoutMs ?? 1_800_000,
        },
        [0, 1],
      );
      const report = parseSmithersReport(
        await readFile(caseReportPath, 'utf8'),
      );
      if (
        report.summary.total !== 1 ||
        report.results[0]?.caseId !== smithersReportedCaseId(shard.caseId)
      ) {
        throw new Error(
          `Smithers ${phase} case report does not match shard ${shard.caseId}`,
        );
      }
      reports.push(report);
      let cumulativeUsage = await projectUsage(
        await exportUsage(config, workspace, usagePath, startedAt, costPolicy),
      );
      cumulativeUsage = await reconcileEconomyUsage(
        config,
        workspace,
        cumulativeUsage,
        usagePath,
        startedAt,
        costPolicy,
      );
      cumulativeUsage = await projectUsage(cumulativeUsage);
      const usageSummary = summarizeUsage(
        parseMeteringUsage(cumulativeUsage),
        costPolicy,
      );
      budget.observe(usageSummary.cloudCharges);
    }
  } finally {
    await stopDaemon(config, workspace);
  }
  const report = combineSmithersReports(config.suite, reports);
  await writePrivateFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const usageJsonl = await projectUsage(
    await exportUsage(config, workspace, usagePath, startedAt, costPolicy),
  );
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
  label: string,
): Promise<void> {
  await checked(
    `BitRouter reward feedback ${label}`,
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

async function discoverDockerImages(
  privateDataSource: string | undefined,
): Promise<string[]> {
  if (!privateDataSource) return [];
  const instances = path.join(privateDataSource, 'instances');
  let entries: string[];
  try {
    entries = await readdir(instances);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const images = new Set<string>();
  for (const entry of entries.sort()) {
    if (!entry.endsWith('.json')) continue;
    const decoded = object(
      JSON.parse(await readFile(path.join(instances, entry), 'utf8')),
      `private instance ${entry}`,
    );
    if (typeof decoded.image === 'string' && decoded.image.trim()) {
      images.add(decoded.image.trim());
    }
  }
  return [...images].sort();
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
  const costPolicy = config.costPolicy ?? DEFAULT_SMITHERS_COST_POLICY;
  const budget = new CloudBudget({
    maximumMicroUsd: config.cloudBudgetMicroUsd ?? 5_000_000,
    caseBoundMicroUsd: config.cloudCaseBoundMicroUsd ?? 1_000_000,
  });
  const authoritativeCloud = costPolicy.economy.authoritativeCloud !== false;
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
  const balanceBefore = authoritativeCloud
    ? await readCloudBalance(config.bitrouterBin)
    : undefined;
  const trainingCasesPath = config.trainingCases ?? config.evaluationCases;
  const trainingCaseCount = parseSmithersCases(
    await readFile(trainingCasesPath, 'utf8'),
  ).length;

  const baselineWorkspace = await prepareSmithersWorkspace({
    sourceConfig: config.bitrouterConfig,
    privateDataSource: config.privateDataSource,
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
    budget,
    costPolicy,
  );
  const weightedTarget = config.requestKey?.trim()
    ? undefined
    : selectCostWeightedExplorationTarget(
        await readFile(baseline.decisionsPath, 'utf8'),
        baseline.usageJsonl,
        costPolicy,
      );
  const target = config.requestKey?.trim() || weightedTarget!.requestKey;
  const targetSelection = {
    strategy: config.requestKey?.trim()
      ? ('explicit' as const)
      : ('normalized_spend' as const),
    requestKey: target,
    normalizedSpendMicroUsd: weightedTarget?.normalizedSpendMicroUsd ?? 0,
  };

  const trainingWorkspace = await prepareSmithersWorkspace({
    sourceConfig: config.bitrouterConfig,
    privateDataSource: config.privateDataSource,
    directory: path.join(runRoot, 'training'),
    port: basePort + 1,
    exploreEnabled: true,
  });
  const trainingShards = await materializeCaseShards(
    trainingCasesPath,
    path.join(trainingWorkspace.shardsRoot, 'training-inputs'),
  );
  for (let episode = 1; episode <= episodes; episode += 1) {
    for (const [index, shard] of trainingShards.entries()) {
      const label = `training-${String(episode).padStart(3, '0')}-case-${String(index + 1).padStart(3, '0')}`;
      const training = await runPhase(
        config,
        trainingWorkspace,
        'training',
        shard.path,
        label,
        budget,
        costPolicy,
        target,
      );
      await applyTrainingReward(config, trainingWorkspace, training, label);
    }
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
  const candidateValidation = validateFrozenCandidate(
    firstExport.raw,
    'smithers',
    target,
  );

  const holdoutWorkspace = await prepareSmithersWorkspace({
    sourceConfig: config.bitrouterConfig,
    policySource: candidatePath,
    privateDataSource: config.privateDataSource,
    directory: path.join(runRoot, 'holdout'),
    port: basePort + 2,
  });
  const holdout = await runPhase(
    config,
    holdoutWorkspace,
    'holdout',
    config.evaluationCases,
    'holdout',
    budget,
    costPolicy,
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
    costPolicy,
  );
  const candidateMetrics = phaseMetrics(
    holdout.report,
    holdout.usageJsonl,
    costPolicy,
  );
  const evaluation = evaluateCandidate(
    baselineMetrics,
    candidateMetrics,
    config.thresholds,
  );
  const cloudBalance = balanceBefore
    ? await waitForCloudBalanceReconciliation({
        beforeBalanceMicroUsd: balanceBefore.balanceMicroUsd,
        requestScopedDebitMicroUsd: budget.spentMicroUsd,
        readBalance: () => readCloudBalance(config.bitrouterBin),
      })
    : undefined;
  const acceptanceFailures = [...evaluation.failures];
  if (budget.snapshot().overshootMicroUsd !== 0) {
    acceptanceFailures.push('Cloud budget overshoot is non-zero');
  }
  if (cloudBalance && !cloudBalance.walletCoversRequestScopedDebit) {
    acceptanceFailures.push(
      'wallet delta does not yet cover authoritative request-scoped debit',
    );
  }
  const accepted = evaluation.accepted && acceptanceFailures.length === 0;
  const manifestPath = path.join(runRoot, 'experiment-manifest.json');
  const provenanceInputs = [
    { label: 'workflow', path: config.workflow },
    { label: 'evaluation-cases', path: config.evaluationCases },
    { label: 'training-cases', path: trainingCasesPath },
    { label: 'bitrouter-config', path: config.bitrouterConfig },
    { label: 'candidate-policy', path: candidatePath },
    ...(config.privateDataSource
      ? [{ label: 'private-data', path: config.privateDataSource }]
      : []),
    ...(config.provenancePaths ?? []).map((inputPath, index) => ({
      label: `provenance-${String(index + 1).padStart(3, '0')}`,
      path: inputPath,
    })),
  ];
  const smithersRoot = process.env.BITROUTER_SMITHERS_ROOT?.trim();
  await writeExperimentManifest({
    output: manifestPath,
    inputs: provenanceInputs,
    commands: [
      {
        label: 'bitrouter',
        executable: config.bitrouterBin,
        args: ['--version'],
      },
      {
        label: 'smithers',
        executable: config.smithersBin,
        args: ['--version'],
      },
    ],
    gitRepositories: [
      { label: 'bitrouter-agent', path: process.cwd() },
      ...(smithersRoot ? [{ label: 'smithers', path: smithersRoot }] : []),
    ],
    dockerImages: await discoverDockerImages(config.privateDataSource),
    config: {
      suite: config.suite,
      strongRoute: costPolicy.strong.route,
      economyRoute: costPolicy.economy.route,
      strongRates: costPolicy.strong.rates,
      economyReconciliationRates: costPolicy.economy.reconciliationRates,
      evaluationCases: baseline.report.summary.total,
      trainingCases: trainingCaseCount,
      budget: budget.snapshot(),
    },
  });
  const report: SmithersOptimizationReport = {
    schemaVersion: 2,
    accepted,
    acceptanceFailures,
    suite: config.suite,
    routes: {
      strong: costPolicy.strong.route,
      economy: costPolicy.economy.route,
    },
    evaluationCases: baseline.report.summary.total,
    trainingCases: trainingCaseCount,
    explorationTargetSelection: targetSelection,
    trainingEpisodes: episodes,
    baseline: baselineMetrics,
    candidate: candidateMetrics,
    evaluation,
    budget: budget.snapshot(),
    ...(cloudBalance ? { cloudBalance } : {}),
    candidatePolicy: {
      ...candidateValidation,
      path: candidatePath,
      ...(firstExport.routerDigest
        ? { bitrouterDigest: firstExport.routerDigest }
        : {}),
      deterministic: true,
    },
    provenance: { manifestPath },
    caveats: [
      'Normalized API-equivalent savings do not reduce the Codex subscription cash payment.',
      'The frozen YAML is byte deterministic; model outputs and online experiment outcomes are not.',
      'The MVP optimizes one exact request key and uses a small fixed holdout.',
    ],
  };
  const reportPath = path.join(runRoot, 'optimization-report.json');
  const markdownPath = path.join(runRoot, 'optimization-report.md');
  await writePrivateFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  await writePrivateFile(
    markdownPath,
    renderSmithersOptimizationMarkdown(report),
  );
  await scanArtifactTreeForSecrets(runRoot, {
    excludeBenchmarkWorktrees: true,
  });
  return {
    accepted,
    artifacts: [candidatePath, reportPath, markdownPath, manifestPath],
    report,
  };
}
