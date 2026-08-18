interface PhaseSummary {
  passedCount: number;
  caseCount: number;
  normalizedCostPerSuccessMicroUsd: number | null;
  normalizedCostMicroUsd: number;
  actualCloudDebitMicroUsd: number;
}

export interface SmithersMarkdownReport {
  suite: string;
  accepted: boolean;
  acceptanceFailures: string[];
  routes: { strong: string; economy: string };
  evaluationCases: number;
  trainingCases: number;
  explorationTargetSelection: {
    strategy: string;
    requestKey: string;
    normalizedSpendMicroUsd: number;
  };
  baseline: PhaseSummary;
  candidate: PhaseSummary;
  evaluation: {
    accepted: boolean;
    inconclusive: boolean;
    qualityDrop: number;
    costReduction: number | null;
    failures: string[];
  };
  budget: {
    maximumMicroUsd: number;
    caseBoundMicroUsd: number;
    spentMicroUsd: number;
    overshootMicroUsd: number;
    requestCount: number;
  };
  cloudBalance?: {
    walletDeltaMicroUsd: number;
    requestScopedDebitMicroUsd: number;
    externalConcurrentDebitMicroUsd: number;
    matched: boolean;
    walletCoversRequestScopedDebit: boolean;
  };
  candidatePolicy: {
    sha256: string;
    deterministic: boolean;
    lockedTier: string;
    maxDowngradedRequestsPerSession: number;
  };
  caveats: string[];
}

function integer(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function costPerSuccess(value: number | null): string {
  return value === null ? 'inconclusive' : `${integer(value)} micro-USD`;
}

function percent(value: number | null): string {
  return value === null ? 'inconclusive' : `${(value * 100).toFixed(2)}%`;
}

export function renderSmithersOptimizationMarkdown(
  report: SmithersMarkdownReport,
): string {
  const status = report.evaluation.inconclusive
    ? 'INCONCLUSIVE'
    : report.accepted
      ? 'ACCEPTED'
      : 'REJECTED';
  const lines = [
    `# Smithers policy optimization: ${report.suite}`,
    '',
    `**Result:** ${status}`,
    '',
    `- Strong route: \`${report.routes.strong}\``,
    `- Economy route: \`${report.routes.economy}\``,
    `- Evaluation/training cases: ${report.evaluationCases} / ${report.trainingCases}`,
    `- Selected request key: \`${report.explorationTargetSelection.requestKey}\` (${report.explorationTargetSelection.strategy}, ${integer(report.explorationTargetSelection.normalizedSpendMicroUsd)} normalized micro-USD)`,
    '',
    '## Outcome',
    '',
    '| Metric | Baseline | Candidate |',
    '| --- | ---: | ---: |',
    `| Successful cases | ${report.baseline.passedCount} / ${report.baseline.caseCount} | ${report.candidate.passedCount} / ${report.candidate.caseCount} |`,
    `| Normalized cost | ${integer(report.baseline.normalizedCostMicroUsd)} micro-USD | ${integer(report.candidate.normalizedCostMicroUsd)} micro-USD |`,
    `| Normalized cost per success | ${costPerSuccess(report.baseline.normalizedCostPerSuccessMicroUsd)} | ${costPerSuccess(report.candidate.normalizedCostPerSuccessMicroUsd)} |`,
    `| Actual BitRouter Cloud debit | ${integer(report.baseline.actualCloudDebitMicroUsd)} micro-USD | ${integer(report.candidate.actualCloudDebitMicroUsd)} micro-USD |`,
    '',
    `Normalized cost reduction: **${percent(report.evaluation.costReduction)}**.`,
    '',
    '## Budget and candidate',
    '',
    `- Cloud debit: ${integer(report.budget.spentMicroUsd)} micro-USD of ${integer(report.budget.maximumMicroUsd)} micro-USD; overshoot ${integer(report.budget.overshootMicroUsd)} micro-USD.`,
    `- Conservative next-case bound: ${integer(report.budget.caseBoundMicroUsd)} micro-USD.`,
    `- Frozen candidate: ${report.candidatePolicy.lockedTier}, SHA-256 \`${report.candidatePolicy.sha256}\`, byte deterministic: ${String(report.candidatePolicy.deterministic)}.`,
    `- Per-session downgrade budget: ${integer(report.candidatePolicy.maxDowngradedRequestsPerSession)} requests; later matching requests escalate to strong.`,
  ];
  if (report.cloudBalance) {
    lines.push(
      `- Wallet delta: ${integer(report.cloudBalance.walletDeltaMicroUsd)} micro-USD; authoritative request-scoped debit: ${integer(report.cloudBalance.requestScopedDebitMicroUsd)} micro-USD; concurrent external debit: ${integer(report.cloudBalance.externalConcurrentDebitMicroUsd)} micro-USD; exact match: ${String(report.cloudBalance.matched)}.`,
    );
  }
  if (report.acceptanceFailures.length) {
    lines.push('', '## Failed gates', '');
    for (const failure of report.acceptanceFailures) lines.push(`- ${failure}`);
  }
  lines.push('', '## Caveats', '');
  for (const caveat of report.caveats) lines.push(`- ${caveat}`);
  return `${lines.join('\n')}\n`;
}
