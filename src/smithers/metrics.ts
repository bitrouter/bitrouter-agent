import type { SmithersEvalReport } from './report';
import {
  parseMeteringUsage,
  summarizeUsage,
  type SmithersCostPolicy,
  type SmithersCostRollup,
  type SmithersTokenBuckets,
} from './cost';

export interface SmithersPhaseMetrics {
  caseCount: number;
  passedCount: number;
  passRate: number;
  failedCaseIds: string[];
  criticalFailedCaseIds: string[];
  meteredRequestCount: number;
  unknownChargeCount: number;
  totalCostMicroUsd: number;
  costPerSuccessMicroUsd: number | null;
  normalizedCostMicroUsd: number;
  normalizedCostPerSuccessMicroUsd: number | null;
  actualCloudDebitMicroUsd: number;
  tokens: SmithersTokenBuckets;
  byProvider: Record<string, SmithersCostRollup>;
  byModel: Record<string, SmithersCostRollup>;
}

export interface CandidateThresholds {
  maxQualityDrop: number;
  minCostReduction: number;
}

export interface CandidateEvaluation {
  accepted: boolean;
  inconclusive: boolean;
  qualityDrop: number;
  costReduction: number | null;
  criticalRegressions: string[];
  failures: string[];
  thresholds: CandidateThresholds;
}

const DEFAULT_THRESHOLDS: CandidateThresholds = {
  maxQualityDrop: 0.05,
  minCostReduction: 0.2,
};

export function phaseMetrics(
  report: SmithersEvalReport,
  meteringUsageJsonl: string,
  policy: SmithersCostPolicy,
): SmithersPhaseMetrics {
  const usage = summarizeUsage(parseMeteringUsage(meteringUsageJsonl), policy);
  const normalizedCostPerSuccessMicroUsd =
    report.summary.passed > 0
      ? usage.normalizedCostMicroUsd / report.summary.passed
      : null;
  const failed = report.results.filter((result) => !result.passed);
  return {
    caseCount: report.summary.total,
    passedCount: report.summary.passed,
    passRate: report.summary.passed / report.summary.total,
    failedCaseIds: failed.map((result) => result.caseId).sort(),
    criticalFailedCaseIds: failed
      .filter((result) => result.critical)
      .map((result) => result.caseId)
      .sort(),
    meteredRequestCount: usage.requests,
    unknownChargeCount: 0,
    totalCostMicroUsd: usage.normalizedCostMicroUsd,
    costPerSuccessMicroUsd: normalizedCostPerSuccessMicroUsd,
    normalizedCostMicroUsd: usage.normalizedCostMicroUsd,
    normalizedCostPerSuccessMicroUsd,
    actualCloudDebitMicroUsd: usage.actualCloudDebitMicroUsd,
    tokens: usage.tokens,
    byProvider: usage.byProvider,
    byModel: usage.byModel,
  };
}

export function evaluateCandidate(
  baseline: SmithersPhaseMetrics,
  candidate: SmithersPhaseMetrics,
  overrides: Partial<CandidateThresholds> = {},
): CandidateEvaluation {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...overrides };
  const qualityDrop = baseline.passRate - candidate.passRate;
  const canCompareCost =
    baseline.normalizedCostPerSuccessMicroUsd !== null &&
    baseline.normalizedCostPerSuccessMicroUsd > 0 &&
    candidate.normalizedCostPerSuccessMicroUsd !== null;
  const costReduction = canCompareCost
    ? 1 -
      candidate.normalizedCostPerSuccessMicroUsd! /
        baseline.normalizedCostPerSuccessMicroUsd!
    : null;
  const baselineCriticalFailures = new Set(baseline.criticalFailedCaseIds);
  const criticalRegressions = candidate.criticalFailedCaseIds.filter(
    (caseId) => !baselineCriticalFailures.has(caseId),
  );
  const failures: string[] = [];
  if (qualityDrop > thresholds.maxQualityDrop) {
    failures.push(
      `quality drop ${qualityDrop.toFixed(6)} exceeds ${thresholds.maxQualityDrop.toFixed(6)}`,
    );
  }
  if (criticalRegressions.length > 0) {
    failures.push(
      `critical-case regression: ${criticalRegressions.join(', ')}`,
    );
  }
  if (baseline.passedCount === 0) {
    failures.push('baseline has zero successful cases');
  } else if (candidate.passedCount === 0) {
    failures.push('candidate has zero successful cases');
  } else if (!canCompareCost) {
    failures.push('normalized cost per success is not comparable');
  } else if (costReduction! < thresholds.minCostReduction) {
    failures.push(
      `cost reduction ${costReduction!.toFixed(6)} is below ${thresholds.minCostReduction.toFixed(6)}`,
    );
  }
  return {
    accepted: failures.length === 0,
    inconclusive: !canCompareCost,
    qualityDrop,
    costReduction,
    criticalRegressions,
    failures,
    thresholds,
  };
}
