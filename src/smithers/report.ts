export interface SmithersEvalCaseResult {
  caseId: string;
  runId: string;
  status: string;
  passed: boolean;
  durationMs: number;
  critical: boolean;
  error?: string;
  metadata: Record<string, unknown>;
}

export interface SmithersEvalReport {
  suiteId: string;
  summary: { total: number; passed: number; failed: number };
  results: SmithersEvalCaseResult[];
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value.trim();
}

function integer(value: unknown, name: string): number {
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return value as number;
}

export function parseSmithersReport(raw: string): SmithersEvalReport {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Smithers report must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const root = object(decoded, 'Smithers report');
  const suiteId = string(root.suiteId, 'suiteId');
  const sourceResults = root.results;
  if (!Array.isArray(sourceResults) || sourceResults.length === 0) {
    throw new Error('results must be a non-empty array');
  }
  const caseIds = new Set<string>();
  const runIds = new Set<string>();
  const results = sourceResults.map((value, index): SmithersEvalCaseResult => {
    const row = object(value, `results[${index}]`);
    const caseId = string(row.caseId, `results[${index}].caseId`);
    const runId = string(row.runId, `results[${index}].runId`);
    if (caseIds.has(caseId)) throw new Error(`duplicate caseId: ${caseId}`);
    if (runIds.has(runId)) throw new Error(`duplicate runId: ${runId}`);
    caseIds.add(caseId);
    runIds.add(runId);
    if (typeof row.passed !== 'boolean') {
      throw new Error(`results[${index}].passed must be boolean`);
    }
    const metadata =
      row.metadata === undefined
        ? {}
        : object(row.metadata, `results[${index}].metadata`);
    const error =
      row.error === undefined
        ? undefined
        : string(row.error, `results[${index}].error`);
    return {
      caseId,
      runId,
      status: string(row.status, `results[${index}].status`),
      passed: row.passed,
      durationMs: integer(row.durationMs ?? 0, `results[${index}].durationMs`),
      critical: metadata.critical === true,
      ...(error ? { error } : {}),
      metadata,
    };
  });
  const summaryObject = object(root.summary, 'summary');
  const summary = {
    total: integer(summaryObject.total, 'summary.total'),
    passed: integer(summaryObject.passed, 'summary.passed'),
    failed: integer(summaryObject.failed, 'summary.failed'),
  };
  const actualPassed = results.filter((result) => result.passed).length;
  if (
    summary.total !== results.length ||
    summary.passed !== actualPassed ||
    summary.failed !== results.length - actualPassed
  ) {
    throw new Error('summary does not match Smithers case results');
  }
  return { suiteId, summary, results };
}

export function outcomesJsonl(report: SmithersEvalReport): string {
  return `${report.results
    .map((result) =>
      JSON.stringify({
        ...(result.passed
          ? {}
          : { failed_reason: result.error ?? 'verifier_failed' }),
        session_key: result.runId,
        task_id: result.caseId,
        reward: result.passed ? 1 : 0,
      }),
    )
    .join('\n')}\n`;
}
