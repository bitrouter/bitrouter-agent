export interface SmithersCostPolicy {
  strong: {
    route: string;
    providerId: string;
    modelId: string;
    rates: {
      uncachedInput: number;
      cacheRead: number;
      cacheWrite: number;
      output: number;
    };
  };
  economy: {
    route: string;
    providerId: string;
    modelId: string;
    authoritativeCloud?: boolean;
    /** Frozen rates used only to validate an authoritative Cloud receipt. */
    reconciliationRates?: Record<
      string,
      {
        uncachedInput: number;
        cacheRead?: number;
        cacheWrite?: number;
        output: number;
      }
    >;
  };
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
    reconciliationRates: {
      ambient: {
        uncachedInput: 0.84,
        cacheRead: 0.168,
        cacheWrite: 0.84,
        output: 3.99,
      },
      bitrouter: {
        uncachedInput: 0.7125,
        cacheRead: 0.1425,
        cacheWrite: 0.7125,
        output: 3,
      },
    },
  },
};

export function strongUsagePriceOverride(policy: SmithersCostPolicy): string {
  const { rates } = policy.strong;
  const values = [
    rates.uncachedInput,
    rates.cacheRead,
    rates.cacheWrite,
    rates.output,
  ];
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error(
      'strong normalization rates must be non-negative and finite',
    );
  }
  return `${policy.strong.providerId}:${policy.strong.modelId}=${values.join(',')}`;
}

export function economyReconciliationPriceOverrides(
  policy: SmithersCostPolicy,
): string[] {
  const byProvider = policy.economy.reconciliationRates;
  if (!byProvider || !Object.keys(byProvider).length) {
    throw new Error('economy reconciliation rates are required');
  }
  return Object.entries(byProvider)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([providerId, rates]) => {
      const values = [rates.uncachedInput, rates.output];
      const hasCacheRead = rates.cacheRead !== undefined;
      const hasCacheWrite = rates.cacheWrite !== undefined;
      if (hasCacheRead !== hasCacheWrite) {
        throw new Error(
          'economy cache read/write reconciliation rates must be set together',
        );
      }
      if (hasCacheRead && hasCacheWrite) {
        values.splice(1, 0, rates.cacheRead!, rates.cacheWrite!);
      }
      if (values.some((value) => !Number.isFinite(value) || value < 0)) {
        throw new Error(
          'economy reconciliation rates must be non-negative and finite',
        );
      }
      return `${providerId}:${policy.economy.modelId}=${values.join(',')}`;
    });
}

export interface SmithersTokenBuckets {
  uncachedInput: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
}

export interface MeteringUsageRecord extends SmithersTokenBuckets {
  requestId: string;
  providerId: string;
  modelId: string;
  promptTokens: number;
  completionTokens: number;
  usageOrigin: string;
  rawUsage: unknown;
  finalChargeMicroUsd: number | null;
  chargeStatus: string;
  reconciliationStatus: string;
  reconciliationAttempts: number;
  authoritativeReceipt: unknown;
  status?: string;
}

export interface SmithersCostRollup {
  requests: number;
  tokens: SmithersTokenBuckets;
  normalizedCostMicroUsd: number;
  actualCloudDebitMicroUsd: number;
}

export interface SmithersUsageSummary extends SmithersCostRollup {
  byProvider: Record<string, SmithersCostRollup>;
  byModel: Record<string, SmithersCostRollup>;
  cloudCharges: Array<{
    requestId: string;
    actualCloudDebitMicroUsd: number;
  }>;
}

export interface CostWeightedExplorationTarget {
  requestKey: string;
  normalizedSpendMicroUsd: number;
}

const emptyTokens = (): SmithersTokenBuckets => ({
  uncachedInput: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  reasoning: 0,
});

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value.trim();
}

/**
 * Select Cloud requests that need settlement without trusting provisional
 * provider token buckets. The authoritative receipt replaces those buckets
 * before strict metering parsing and cost calculation.
 */
export function pendingEconomyRequestIds(
  raw: string,
  policy: SmithersCostPolicy,
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const [index, line] of raw
    .split(/\r?\n/)
    .filter((entry) => entry.trim())
    .entries()) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(line);
    } catch (error) {
      throw new Error(
        `metering usage line ${index + 1} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const row = object(decoded, `metering usage line ${index + 1}`);
    if (
      row.provider_id !== policy.economy.providerId ||
      row.model_id !== policy.economy.modelId ||
      row.reconciliation_status === 'computed'
    ) {
      continue;
    }
    const requestId = nonEmptyString(
      row.request_id,
      `metering usage line ${index + 1} request_id`,
    );
    if (seen.has(requestId)) {
      throw new Error(`duplicate metering request id: ${requestId}`);
    }
    seen.add(requestId);
    ids.push(requestId);
  }
  return ids;
}

function nonNegativeInteger(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${name} must be a non-negative safe integer`);
  }
  return value as number;
}

function nullableCharge(value: unknown, name: string): number | null {
  if (value === undefined || value === null) return null;
  return nonNegativeInteger(value, name);
}

function parseUsageRow(value: unknown, line: number): MeteringUsageRecord {
  const row = object(value, `metering usage line ${line}`);
  const record: MeteringUsageRecord = {
    requestId: nonEmptyString(
      row.request_id,
      `metering usage line ${line} request_id`,
    ),
    providerId: nonEmptyString(
      row.provider_id,
      `metering usage line ${line} provider_id`,
    ),
    modelId: nonEmptyString(
      row.model_id,
      `metering usage line ${line} model_id`,
    ),
    promptTokens: nonNegativeInteger(
      row.prompt_tokens,
      `metering usage line ${line} prompt_tokens`,
    ),
    completionTokens: nonNegativeInteger(
      row.completion_tokens,
      `metering usage line ${line} completion_tokens`,
    ),
    uncachedInput: nonNegativeInteger(
      row.uncached_input_tokens,
      `metering usage line ${line} uncached_input_tokens`,
    ),
    cacheRead: nonNegativeInteger(
      row.cache_read_tokens,
      `metering usage line ${line} cache_read_tokens`,
    ),
    cacheWrite: nonNegativeInteger(
      row.cache_write_tokens,
      `metering usage line ${line} cache_write_tokens`,
    ),
    output: nonNegativeInteger(
      row.output_tokens,
      `metering usage line ${line} output_tokens`,
    ),
    reasoning: nonNegativeInteger(
      row.reasoning_tokens,
      `metering usage line ${line} reasoning_tokens`,
    ),
    usageOrigin: nonEmptyString(
      row.usage_origin,
      `metering usage line ${line} usage_origin`,
    ),
    rawUsage: row.raw_usage,
    finalChargeMicroUsd: nullableCharge(
      row.final_charge_micro_usd,
      `metering usage line ${line} final_charge_micro_usd`,
    ),
    chargeStatus: nonEmptyString(
      row.charge_status,
      `metering usage line ${line} charge_status`,
    ),
    reconciliationStatus: nonEmptyString(
      row.reconciliation_status,
      `metering usage line ${line} reconciliation_status`,
    ),
    reconciliationAttempts: nonNegativeInteger(
      row.reconciliation_attempts ?? 0,
      `metering usage line ${line} reconciliation_attempts`,
    ),
    authoritativeReceipt: row.authoritative_receipt,
    ...(typeof row.status === 'string' ? { status: row.status } : {}),
  };
  if (
    record.promptTokens !==
    record.uncachedInput + record.cacheRead + record.cacheWrite
  ) {
    throw new Error(
      `metering usage ${record.requestId} prompt token buckets do not match prompt_tokens`,
    );
  }
  if (record.completionTokens !== record.output + record.reasoning) {
    throw new Error(
      `metering usage ${record.requestId} output token buckets do not match completion_tokens`,
    );
  }
  return record;
}

export function parseMeteringUsage(raw: string): MeteringUsageRecord[] {
  const lines = raw.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) throw new Error('metering usage is empty');
  const seen = new Set<string>();
  return lines.map((line, index) => {
    let decoded: unknown;
    try {
      decoded = JSON.parse(line);
    } catch (error) {
      throw new Error(
        `metering usage line ${index + 1} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const row = parseUsageRow(decoded, index + 1);
    if (seen.has(row.requestId)) {
      throw new Error(`duplicate metering request id: ${row.requestId}`);
    }
    seen.add(row.requestId);
    return row;
  });
}

function validateRates(policy: SmithersCostPolicy): void {
  for (const [name, value] of Object.entries(policy.strong.rates)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`strong ${name} rate must be non-negative and finite`);
    }
  }
}

export function normalizedStrongCharge(
  row: MeteringUsageRecord,
  policy: SmithersCostPolicy,
): number {
  validateRates(policy);
  const rates = policy.strong.rates;
  return Math.round(
    row.uncachedInput * rates.uncachedInput +
      row.cacheRead * rates.cacheRead +
      row.cacheWrite * rates.cacheWrite +
      (row.output + row.reasoning) * rates.output,
  );
}

function requireStrongEvidence(row: MeteringUsageRecord): void {
  if (
    row.usageOrigin !== 'provider_reported' ||
    row.reconciliationStatus !== 'not_applicable' ||
    !row.rawUsage ||
    typeof row.rawUsage !== 'object'
  ) {
    throw new Error(
      `strong usage ${row.requestId} requires provider-reported token evidence`,
    );
  }
}

function receiptMatches(row: MeteringUsageRecord): boolean {
  if (
    row.finalChargeMicroUsd === null ||
    !row.authoritativeReceipt ||
    typeof row.authoritativeReceipt !== 'object' ||
    Array.isArray(row.authoritativeReceipt)
  ) {
    return false;
  }
  const receipt = row.authoritativeReceipt as Record<string, unknown>;
  if (
    receipt.request_id !== row.requestId ||
    receipt.state !== 'computed' ||
    receipt.provider_id !== row.providerId ||
    receipt.model_id !== row.modelId ||
    receipt.final_charge_micro_usd !== row.finalChargeMicroUsd
  ) {
    return false;
  }
  if (!receipt.usage || typeof receipt.usage !== 'object') return false;
  const usage = receipt.usage as Record<string, unknown>;
  return (
    usage.uncached_input_tokens === row.uncachedInput &&
    usage.cache_read_tokens === row.cacheRead &&
    usage.cache_write_tokens === row.cacheWrite &&
    usage.output_tokens === row.output &&
    usage.reasoning_tokens === row.reasoning
  );
}

function requireEconomyEvidence(row: MeteringUsageRecord): number {
  if (
    row.usageOrigin !== 'authoritative_receipt' ||
    row.reconciliationStatus !== 'computed' ||
    row.chargeStatus !== 'computed' ||
    row.reconciliationAttempts < 1 ||
    row.finalChargeMicroUsd === null
  ) {
    throw new Error(
      `economy usage ${row.requestId} requires computed authoritative reconciliation`,
    );
  }
  if (!receiptMatches(row)) {
    throw new Error(
      `economy usage ${row.requestId} authoritative receipt does not match exported usage`,
    );
  }
  return row.finalChargeMicroUsd;
}

function classifiedCharge(
  row: MeteringUsageRecord,
  policy: SmithersCostPolicy,
): { normalized: number; cloud: number } {
  if (
    row.providerId === policy.strong.providerId &&
    row.modelId === policy.strong.modelId
  ) {
    requireStrongEvidence(row);
    return { normalized: normalizedStrongCharge(row, policy), cloud: 0 };
  }
  if (
    row.modelId === policy.economy.modelId &&
    ((policy.economy.authoritativeCloud === false &&
      row.providerId === policy.economy.providerId) ||
      Object.hasOwn(policy.economy.reconciliationRates ?? {}, row.providerId))
  ) {
    if (policy.economy.authoritativeCloud === false) {
      requireStrongEvidence(row);
      if (row.chargeStatus !== 'computed' || row.finalChargeMicroUsd === null) {
        throw new Error(
          `local economy usage ${row.requestId} requires computed charge evidence`,
        );
      }
      return { normalized: row.finalChargeMicroUsd, cloud: 0 };
    }
    const cloud = requireEconomyEvidence(row);
    return { normalized: cloud, cloud };
  }
  throw new Error(
    `unexpected provider/model ${row.providerId}/${row.modelId} in Smithers usage`,
  );
}

function addTokens(
  target: SmithersTokenBuckets,
  source: SmithersTokenBuckets,
): void {
  target.uncachedInput += source.uncachedInput;
  target.cacheRead += source.cacheRead;
  target.cacheWrite += source.cacheWrite;
  target.output += source.output;
  target.reasoning += source.reasoning;
}

function addRollup(
  rollups: Record<string, SmithersCostRollup>,
  key: string,
  row: MeteringUsageRecord,
  normalized: number,
  cloud: number,
): void {
  const rollup = (rollups[key] ??= {
    requests: 0,
    tokens: emptyTokens(),
    normalizedCostMicroUsd: 0,
    actualCloudDebitMicroUsd: 0,
  });
  rollup.requests += 1;
  addTokens(rollup.tokens, row);
  rollup.normalizedCostMicroUsd += normalized;
  rollup.actualCloudDebitMicroUsd += cloud;
}

export function summarizeUsage(
  rows: MeteringUsageRecord[],
  policy: SmithersCostPolicy,
): SmithersUsageSummary {
  if (!rows.length) throw new Error('metering usage is empty');
  const summary: SmithersUsageSummary = {
    requests: 0,
    tokens: emptyTokens(),
    normalizedCostMicroUsd: 0,
    actualCloudDebitMicroUsd: 0,
    byProvider: {},
    byModel: {},
    cloudCharges: [],
  };
  for (const row of rows) {
    const charge = classifiedCharge(row, policy);
    summary.requests += 1;
    addTokens(summary.tokens, row);
    summary.normalizedCostMicroUsd += charge.normalized;
    summary.actualCloudDebitMicroUsd += charge.cloud;
    addRollup(
      summary.byProvider,
      row.providerId,
      row,
      charge.normalized,
      charge.cloud,
    );
    addRollup(
      summary.byModel,
      `${row.providerId}:${row.modelId}`,
      row,
      charge.normalized,
      charge.cloud,
    );
    if (charge.cloud > 0) {
      summary.cloudCharges.push({
        requestId: row.requestId,
        actualCloudDebitMicroUsd: charge.cloud,
      });
    }
  }
  return summary;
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

export function selectCostWeightedExplorationTarget(
  decisionsJsonl: string,
  usageJsonl: string,
  policy: SmithersCostPolicy,
): CostWeightedExplorationTarget {
  const usage = parseMeteringUsage(usageJsonl);
  const usageByRequest = new Map(usage.map((row) => [row.requestId, row]));
  const seenRequests = new Set<string>();
  const spendByKey = new Map<string, number>();
  for (const row of decisionRows(decisionsJsonl)) {
    const requestId = nonEmptyString(row.request_id, 'decision request_id');
    if (seenRequests.has(requestId)) {
      throw new Error(`duplicate policy decision request id: ${requestId}`);
    }
    seenRequests.add(requestId);
    const staticallyEligible =
      typeof row.static_tier === 'string' &&
      row.static_tier === row.selected_tier;
    if (
      row.pinned === true ||
      (row.request_qualified !== true && !staticallyEligible) ||
      row.workflow_state === 'opening' ||
      row.workflow_state === 'finalization'
    ) {
      continue;
    }
    if (typeof row.workflow_state !== 'string' || !row.workflow_state.trim()) {
      continue;
    }
    const requestKey = nonEmptyString(row.request_key, 'decision request_key');
    const usageRow = usageByRequest.get(requestId);
    if (!usageRow) {
      throw new Error(`eligible decision missing metering usage: ${requestId}`);
    }
    const normalized = classifiedCharge(usageRow, policy).normalized;
    spendByKey.set(requestKey, (spendByKey.get(requestKey) ?? 0) + normalized);
  }
  const target = [...spendByKey].sort(
    ([keyA, spendA], [keyB, spendB]) =>
      spendB - spendA || (keyA < keyB ? -1 : keyA > keyB ? 1 : 0),
  )[0];
  if (!target) {
    throw new Error(
      'baseline produced no qualified, unpinned midstream request key to optimize',
    );
  }
  return { requestKey: target[0], normalizedSpendMicroUsd: target[1] };
}
