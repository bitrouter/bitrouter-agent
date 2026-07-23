import { runProcess } from './process';

export interface CloudBalanceSnapshot {
  balanceMicroUsd: number;
  pendingDebitsMicroUsd: number;
  availableMicroUsd: number;
  currency: 'USD';
}

export interface CloudBalanceReconciliation {
  beforeBalanceMicroUsd: number;
  afterBalanceMicroUsd: number;
  walletDeltaMicroUsd: number;
  requestScopedDebitMicroUsd: number;
  differenceMicroUsd: number;
  matched: boolean;
  walletCoversRequestScopedDebit: boolean;
  externalConcurrentDebitMicroUsd: number;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('cloud balance must be a JSON object');
  }
  return value as Record<string, unknown>;
}

function nonNegativeInteger(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${name} must be a non-negative safe integer`);
  }
  return value as number;
}

export function parseCloudBalance(raw: string): CloudBalanceSnapshot {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `cloud balance must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const row = object(decoded);
  if (row.currency !== 'USD') {
    throw new Error('cloud balance currency must be USD');
  }
  return {
    balanceMicroUsd: nonNegativeInteger(
      row.balance_micro_usd,
      'balance_micro_usd',
    ),
    pendingDebitsMicroUsd: nonNegativeInteger(
      row.pending_debits_micro_usd,
      'pending_debits_micro_usd',
    ),
    availableMicroUsd: nonNegativeInteger(
      row.available_micro_usd,
      'available_micro_usd',
    ),
    currency: 'USD',
  };
}

export async function readCloudBalance(
  bitrouterBin: string,
): Promise<CloudBalanceSnapshot> {
  const result = await runProcess(
    bitrouterBin,
    ['cloud', 'billing', 'balance', '--json'],
    { timeoutMs: 30_000 },
  );
  if (result.timedOut) throw new Error('cloud balance command timed out');
  if (result.exitCode !== 0) {
    throw new Error(
      `cloud balance command failed with exit ${String(result.exitCode)}${result.stderr.trim() ? `: ${result.stderr.trim()}` : ''}`,
    );
  }
  return parseCloudBalance(result.stdout);
}

export function reconcileCloudBalance(input: {
  beforeBalanceMicroUsd: number;
  afterBalanceMicroUsd: number;
  requestScopedDebitMicroUsd: number;
}): CloudBalanceReconciliation {
  const beforeBalanceMicroUsd = nonNegativeInteger(
    input.beforeBalanceMicroUsd,
    'before balance',
  );
  const afterBalanceMicroUsd = nonNegativeInteger(
    input.afterBalanceMicroUsd,
    'after balance',
  );
  const requestScopedDebitMicroUsd = nonNegativeInteger(
    input.requestScopedDebitMicroUsd,
    'request-scoped debit',
  );
  const walletDeltaMicroUsd = beforeBalanceMicroUsd - afterBalanceMicroUsd;
  const differenceMicroUsd = walletDeltaMicroUsd - requestScopedDebitMicroUsd;
  const walletCoversRequestScopedDebit = differenceMicroUsd >= 0;
  return {
    beforeBalanceMicroUsd,
    afterBalanceMicroUsd,
    walletDeltaMicroUsd,
    requestScopedDebitMicroUsd,
    differenceMicroUsd,
    matched: differenceMicroUsd === 0,
    walletCoversRequestScopedDebit,
    externalConcurrentDebitMicroUsd: Math.max(0, differenceMicroUsd),
  };
}

export async function waitForCloudBalanceReconciliation(input: {
  beforeBalanceMicroUsd: number;
  requestScopedDebitMicroUsd: number;
  readBalance: () => Promise<CloudBalanceSnapshot>;
  timeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<CloudBalanceReconciliation> {
  const timeoutMs = input.timeoutMs ?? 60_000;
  const pollIntervalMs = input.pollIntervalMs ?? 1_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
    throw new Error(
      'Cloud balance wait timeout must be a non-negative integer',
    );
  }
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1) {
    throw new Error('Cloud balance poll interval must be a positive integer');
  }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const balance = await input.readBalance();
    const reconciliation = reconcileCloudBalance({
      beforeBalanceMicroUsd: input.beforeBalanceMicroUsd,
      afterBalanceMicroUsd: balance.balanceMicroUsd,
      requestScopedDebitMicroUsd: input.requestScopedDebitMicroUsd,
    });
    if (
      reconciliation.walletCoversRequestScopedDebit ||
      Date.now() >= deadline
    ) {
      return reconciliation;
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}
