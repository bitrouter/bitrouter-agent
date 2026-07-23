import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readCloudBalance,
  waitForCloudBalanceReconciliation,
} from '../../src/smithers/cloud';
import {
  DEFAULT_SMITHERS_COST_POLICY,
  economyReconciliationPriceOverrides,
  parseMeteringUsage,
  pendingEconomyRequestIds,
  summarizeUsage,
} from '../../src/smithers/cost';
import { runProcess } from '../../src/smithers/process';
import { scanArtifactTreeForSecrets } from '../../src/smithers/provenance';
import { prepareSmithersWorkspace } from '../../src/smithers/workspace';

interface SmokeArguments {
  bitrouterBin: string;
  config: string;
  out: string;
}

function argumentsFrom(argv: string[]): SmokeArguments {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!name?.startsWith('--') || !value) {
      throw new Error(
        'usage: smoke-models.ts --bitrouter-bin <path> --config <path> --out <directory>',
      );
    }
    values.set(name, value);
  }
  const bitrouterBin = values.get('--bitrouter-bin');
  const config = values.get('--config');
  const out = values.get('--out');
  if (!bitrouterBin || !config || !out || values.size !== 3) {
    throw new Error(
      'usage: smoke-models.ts --bitrouter-bin <path> --config <path> --out <directory>',
    );
  }
  return {
    bitrouterBin: path.resolve(bitrouterBin),
    config: path.resolve(config),
    out: path.resolve(out),
  };
}

async function checked(
  label: string,
  executable: string,
  args: readonly string[],
): Promise<void> {
  const result = await runProcess(executable, args, { timeoutMs: 120_000 });
  if (result.timedOut || result.exitCode !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new Error(
      `${label} failed${result.timedOut ? ' by timeout' : ` with exit ${String(result.exitCode)}`}${detail ? `: ${detail}` : ''}`,
    );
  }
}

async function waitForDaemon(baseUrl: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  const health = `${baseUrl.replace(/\/v1\/?$/, '')}/health`;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(health, {
        signal: AbortSignal.timeout(750),
      });
      if (response.ok) return;
    } catch {
      // The bounded startup race is expected.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`BitRouter daemon did not become healthy at ${health}`);
}

async function completion(baseUrl: string, model: string): Promise<string> {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-bitrouter-workflow-id': 'swe-evo-provider-smoke',
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'system',
          content:
            'This is a protocol probe. Output exactly the two ASCII uppercase letters OK and nothing else.',
        },
        { role: 'user', content: 'Reply with only OK.' },
      ],
      max_tokens:
        model === DEFAULT_SMITHERS_COST_POLICY.economy.route ? 128 : 16,
      ...(model === DEFAULT_SMITHERS_COST_POLICY.economy.route
        ? { temperature: 0 }
        : {}),
      stream: false,
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await response.json()) as {
    error?: { message?: string };
    choices?: Array<{ message?: { content?: string } }>;
  };
  if (!response.ok) {
    throw new Error(
      `model ${model} returned ${response.status}: ${body.error?.message ?? 'unknown error'}`,
    );
  }
  const content = body.choices?.[0]?.message?.content?.trim();
  if (content !== 'OK') {
    throw new Error(`model ${model} did not reply exactly OK`);
  }
  return content;
}

function defaultCloudCredentialsPath(): string {
  const dataRoot = process.env.XDG_DATA_HOME?.trim()
    ? path.resolve(process.env.XDG_DATA_HOME)
    : path.join(os.homedir(), '.local', 'share');
  return path.join(dataRoot, 'bitrouter', 'account-credentials.json');
}

async function exportUsage(
  args: SmokeArguments,
  databasePath: string,
  output: string,
  since: Date,
): Promise<string> {
  await checked('metering export', args.bitrouterBin, [
    'workflow-state',
    'metering-usage',
    '--database-url',
    `sqlite://${databasePath}`,
    '--output',
    output,
    '--since',
    new Date(since.getTime() - 2_000).toISOString(),
    '--until',
    new Date(Date.now() + 2_000).toISOString(),
  ]);
  return readFile(output, 'utf8');
}

async function main(): Promise<void> {
  const args = argumentsFrom(process.argv.slice(2));
  await mkdir(args.out, { recursive: true, mode: 0o700 });
  await chmod(args.out, 0o700);
  const balanceBefore = await readCloudBalance(args.bitrouterBin);
  const workspace = await prepareSmithersWorkspace({
    sourceConfig: args.config,
    directory: path.join(args.out, 'workspace'),
    port: 48_771,
  });
  const startedAt = new Date();
  let started = false;
  const responses: Record<string, string> = {};
  try {
    await checked('start BitRouter daemon', args.bitrouterBin, [
      'start',
      '--config',
      workspace.configPath,
    ]);
    started = true;
    await waitForDaemon(workspace.baseUrl);
    for (const model of [
      DEFAULT_SMITHERS_COST_POLICY.strong.route,
      DEFAULT_SMITHERS_COST_POLICY.economy.route,
    ]) {
      responses[model] = await completion(workspace.baseUrl, model);
    }
  } finally {
    if (started) {
      await checked('stop BitRouter daemon', args.bitrouterBin, [
        'stop',
        '--config',
        workspace.configPath,
      ]);
    }
  }

  const usagePath = path.join(args.out, 'metering-usage.jsonl');
  let usageRaw = await exportUsage(
    args,
    workspace.databasePath,
    usagePath,
    startedAt,
  );
  const pendingEconomy = pendingEconomyRequestIds(
    usageRaw,
    DEFAULT_SMITHERS_COST_POLICY,
  );
  if (pendingEconomy.length) {
    await checked('metering reconciliation', args.bitrouterBin, [
      'workflow-state',
      'reconcile-metering',
      '--database-url',
      `sqlite://${workspace.databasePath}`,
      '--credentials-file',
      defaultCloudCredentialsPath(),
      ...economyReconciliationPriceOverrides(
        DEFAULT_SMITHERS_COST_POLICY,
      ).flatMap((price) => ['--price', price]),
      ...pendingEconomy.flatMap((requestId) => ['--request-id', requestId]),
    ]);
    usageRaw = await exportUsage(
      args,
      workspace.databasePath,
      usagePath,
      startedAt,
    );
  }
  const rows = parseMeteringUsage(usageRaw);
  const usage = summarizeUsage(rows, DEFAULT_SMITHERS_COST_POLICY);
  if (rows.length !== 2)
    throw new Error(`provider smoke requires 2 usage rows; got ${rows.length}`);
  const strongRow = rows.find(
    (row) =>
      row.providerId === DEFAULT_SMITHERS_COST_POLICY.strong.providerId &&
      row.modelId === DEFAULT_SMITHERS_COST_POLICY.strong.modelId,
  );
  const economyRow = rows.find(
    (row) =>
      row.modelId === DEFAULT_SMITHERS_COST_POLICY.economy.modelId &&
      Object.hasOwn(
        DEFAULT_SMITHERS_COST_POLICY.economy.reconciliationRates ?? {},
        row.providerId,
      ),
  );
  if (!strongRow || !economyRow) {
    throw new Error('provider smoke returned unexpected metering identities');
  }
  if (usage.actualCloudDebitMicroUsd >= 1_000_000) {
    throw new Error(
      'provider smoke Cloud debit reached the $1 pilot checkpoint',
    );
  }
  const reconciliation = await waitForCloudBalanceReconciliation({
    beforeBalanceMicroUsd: balanceBefore.balanceMicroUsd,
    requestScopedDebitMicroUsd: usage.actualCloudDebitMicroUsd,
    readBalance: () => readCloudBalance(args.bitrouterBin),
  });
  const summaryPath = path.join(args.out, 'summary.json');
  await writeFile(
    summaryPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        models: responses,
        requests: rows.map((row) => ({
          requestId: row.requestId,
          providerId: row.providerId,
          modelId: row.modelId,
          tokenBuckets: {
            uncachedInput: row.uncachedInput,
            cacheRead: row.cacheRead,
            cacheWrite: row.cacheWrite,
            output: row.output,
            reasoning: row.reasoning,
          },
          finalChargeMicroUsd: row.finalChargeMicroUsd,
          chargeStatus: row.chargeStatus,
          reconciliationStatus: row.reconciliationStatus,
        })),
        usage,
        balance: reconciliation,
      },
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  );
  await chmod(summaryPath, 0o600);
  await scanArtifactTreeForSecrets(args.out);
  process.stdout.write(
    `${JSON.stringify({ summary: summaryPath, reconciliation })}\n`,
  );
  if (!reconciliation.matched) {
    throw new Error('Cloud wallet delta did not match request-scoped debit');
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
