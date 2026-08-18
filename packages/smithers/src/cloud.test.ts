import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseCloudBalance,
  readCloudBalance,
  reconcileCloudBalance,
  waitForCloudBalanceReconciliation,
} from './cloud';

describe('Cloud balance evidence', () => {
  it('parses machine-readable micro-USD fields without rounding', () => {
    expect(
      parseCloudBalance(
        JSON.stringify({
          balance_micro_usd: 14_751_690,
          pending_debits_micro_usd: 0,
          available_micro_usd: 14_751_690,
          currency: 'USD',
        }),
      ),
    ).toEqual({
      balanceMicroUsd: 14_751_690,
      pendingDebitsMicroUsd: 0,
      availableMicroUsd: 14_751_690,
      currency: 'USD',
    });
  });

  it('spawns the exact JSON balance command without a shell', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'smithers-cloud-'));
    const executable = path.join(directory, 'fake-bitrouter');
    await writeFile(
      executable,
      [
        '#!/usr/bin/env node',
        "if (process.argv.slice(2).join(' ') !== 'cloud billing balance --json') process.exit(9);",
        'process.stdout.write(\'{"balance_micro_usd":50,"pending_debits_micro_usd":2,"available_micro_usd":48,"currency":"USD"}\');',
      ].join('\n'),
      { mode: 0o700 },
    );
    await expect(readCloudBalance(executable)).resolves.toMatchObject({
      balanceMicroUsd: 50,
      availableMicroUsd: 48,
    });
  });

  it('treats wallet delta as reconciliation evidence, not the cost source', () => {
    expect(
      reconcileCloudBalance({
        beforeBalanceMicroUsd: 1_000,
        afterBalanceMicroUsd: 920,
        requestScopedDebitMicroUsd: 80,
      }),
    ).toEqual({
      beforeBalanceMicroUsd: 1_000,
      afterBalanceMicroUsd: 920,
      walletDeltaMicroUsd: 80,
      requestScopedDebitMicroUsd: 80,
      differenceMicroUsd: 0,
      matched: true,
      walletCoversRequestScopedDebit: true,
      externalConcurrentDebitMicroUsd: 0,
    });
    expect(
      reconcileCloudBalance({
        beforeBalanceMicroUsd: 1_000,
        afterBalanceMicroUsd: 900,
        requestScopedDebitMicroUsd: 80,
      }),
    ).toMatchObject({
      matched: false,
      walletCoversRequestScopedDebit: true,
      externalConcurrentDebitMicroUsd: 20,
    });
    expect(
      reconcileCloudBalance({
        beforeBalanceMicroUsd: 1_000,
        afterBalanceMicroUsd: 950,
        requestScopedDebitMicroUsd: 80,
      }),
    ).toMatchObject({
      matched: false,
      walletCoversRequestScopedDebit: false,
      externalConcurrentDebitMicroUsd: 0,
    });
  });

  it('waits for the eventually consistent wallet view to reach the receipt debit', async () => {
    const balances = [1_000, 1_000, 920];
    await expect(
      waitForCloudBalanceReconciliation({
        beforeBalanceMicroUsd: 1_000,
        requestScopedDebitMicroUsd: 80,
        readBalance: async () => ({
          balanceMicroUsd: balances.shift() ?? 920,
          pendingDebitsMicroUsd: 0,
          availableMicroUsd: 920,
          currency: 'USD',
        }),
        timeoutMs: 100,
        pollIntervalMs: 1,
      }),
    ).resolves.toMatchObject({ matched: true, walletDeltaMicroUsd: 80 });
  });

  it('accepts excess wallet debit as concurrent traffic once scoped receipts are covered', async () => {
    const balances = [1_000, 950, 890];
    await expect(
      waitForCloudBalanceReconciliation({
        beforeBalanceMicroUsd: 1_000,
        requestScopedDebitMicroUsd: 80,
        readBalance: async () => ({
          balanceMicroUsd: balances.shift() ?? 890,
          pendingDebitsMicroUsd: 0,
          availableMicroUsd: 890,
          currency: 'USD',
        }),
        timeoutMs: 100,
        pollIntervalMs: 1,
      }),
    ).resolves.toMatchObject({
      matched: false,
      walletCoversRequestScopedDebit: true,
      walletDeltaMicroUsd: 110,
      requestScopedDebitMicroUsd: 80,
      externalConcurrentDebitMicroUsd: 30,
    });
  });
});
