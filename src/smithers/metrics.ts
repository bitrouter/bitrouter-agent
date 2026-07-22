import type { SmithersEvalReport } from './report';

export interface SmithersPhaseMetrics {
  caseCount: number;
  passedCount: number;
  passRate: number;
  failedCaseIds: string[];
  criticalFailedCaseIds: string[];
  meteredRequestCount: number;
  unknownChargeCount: number;
  totalCostMicroUsd: number;
  costPerSuccessMicroUsd: number;
}

export interface CandidateThresholds {
  maxQualityDrop: number;
  minCostReduction: number;
}

export interface CandidateEvaluation {
  accepted: boolean;
  qualityDrop: number;
  costReduction: number;
  criticalRegressions: string[];
  failures: string[];
  thresholds: CandidateThresholds;
}

const DEFAULT_THRESHOLDS: CandidateThresholds = {
  maxQualityDrop: 0.05,
  minCostReduction: 0.2,
};

function record(value: unknown, line: number): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`metering usage line ${line} must be an object`);
  }
  return value as Record<string, unknown>;
}

function parseCharges(raw: string): number[] {
  const lines = raw.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) throw new Error('metering usage is empty');
  return lines.map((line, index) => {
    let decoded: unknown;
    try {
      decoded = JSON.parse(line);
    } catch (error) {
      throw new Error(
        `metering usage line ${index + 1} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const charge = record(decoded, index + 1).final_charge_micro_usd;
    if (charge === null || charge === undefined) {
      throw new Error(`metering usage line ${index + 1} has unknown charge`);
    }
    if (!Number.isSafeInteger(charge) || (charge as number) < 0) {
      throw new Error(
        `metering usage line ${index + 1} final_charge_micro_usd must be a non-negative integer`,
      );
    }
    return charge as number;
  });
}

export function phaseMetrics(
  report: SmithersEvalReport,
  meteringUsageJsonl: string,
): SmithersPhaseMetrics {
  if (report.summary.passed === 0) {
    throw new Error('cannot compute cost per success with zero passing cases');
  }
  const charges = parseCharges(meteringUsageJsonl);
  const totalCostMicroUsd = charges.reduce((sum, charge) => sum + charge, 0);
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
    meteredRequestCount: charges.length,
    unknownChargeCount: 0,
    totalCostMicroUsd,
    costPerSuccessMicroUsd: totalCostMicroUsd / report.summary.passed,
  };
}

export function evaluateCandidate(
  baseline: SmithersPhaseMetrics,
  candidate: SmithersPhaseMetrics,
  overrides: Partial<CandidateThresholds> = {},
): CandidateEvaluation {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...overrides };
  if (baseline.costPerSuccessMicroUsd <= 0) {
    throw new Error('baseline cost per success must be greater than zero');
  }
  const qualityDrop = baseline.passRate - candidate.passRate;
  const costReduction =
    1 - candidate.costPerSuccessMicroUsd / baseline.costPerSuccessMicroUsd;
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
  if (costReduction < thresholds.minCostReduction) {
    failures.push(
      `cost reduction ${costReduction.toFixed(6)} is below ${thresholds.minCostReduction.toFixed(6)}`,
    );
  }
  return {
    accepted: failures.length === 0,
    qualityDrop,
    costReduction,
    criticalRegressions,
    failures,
    thresholds,
  };
}
