import path from 'node:path';
import type { Arguments } from 'yargs';
import type { RunConfig } from '@bitrouter/agent';
import { DEFAULT_SMITHERS_COST_POLICY, type SmithersCostPolicy } from './cost';
import type { SmithersOptimizeConfig } from './supervisor';

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text || undefined;
}

function requiredFlag(argv: Arguments, name: string): string {
  const value = optionalString(argv[name]);
  if (!value)
    throw new Error(`--${name} is required for Smithers optimization`);
  return value;
}

function positiveInteger(
  value: unknown,
  fallback: number,
  name: string,
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`--${name} must be a positive integer`);
  }
  return parsed;
}

function fraction(value: unknown, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(`--${name} must be between 0 and 1`);
  }
  return parsed;
}

function nonNegativeNumber(
  value: unknown,
  fallback: number,
  name: string,
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`--${name} must be non-negative and finite`);
  }
  return parsed;
}

function microUsdBudget(
  value: unknown,
  fallback: number,
  name: string,
): number {
  const dollars = nonNegativeNumber(value, fallback, name);
  const microUsd = Math.round(dollars * 1_000_000);
  if (!Number.isSafeInteger(microUsd)) {
    throw new Error(`--${name} is too large`);
  }
  return microUsd;
}

function route(
  value: unknown,
  fallback: string,
  name: string,
): {
  route: string;
  providerId: string;
  modelId: string;
} {
  const resolved = optionalString(value) ?? fallback;
  const separator = resolved.indexOf(':');
  if (
    separator < 1 ||
    separator === resolved.length - 1 ||
    resolved.slice(separator + 1).includes(':')
  ) {
    throw new Error(`--${name} must be provider:model`);
  }
  return {
    route: resolved,
    providerId: resolved.slice(0, separator),
    modelId: resolved.slice(separator + 1),
  };
}

function stringArray(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value])
    .map((entry) => String(entry).trim())
    .filter(Boolean);
}

function executable(installDir: string, value: string): string {
  return value.includes('/') ? path.resolve(installDir, value) : value;
}

export function resolveSmithersOptimizeConfig(
  argv: Arguments,
  base: RunConfig,
): SmithersOptimizeConfig | null {
  const requested = [
    'smithers-workflow',
    'smithers-cases',
    'smithers-training-cases',
    'smithers-suite',
    'smithers-bin',
    'smithers-arg',
    'bitrouter-config',
    'bitrouter-bin',
    'request-key',
    'max-training-episodes',
    'base-port',
    'min-evaluation-cases',
    'max-evaluation-cases',
    'max-quality-drop',
    'min-cost-reduction',
    'process-timeout-ms',
    'smithers-private-data',
    'smithers-provenance-path',
    'strong-route',
    'economy-route',
    'strong-input-usd-per-million',
    'strong-cache-read-usd-per-million',
    'strong-cache-write-usd-per-million',
    'strong-output-usd-per-million',
    'max-cloud-debit-usd',
    'max-cloud-case-usd',
  ].some((name) => argv[name] !== undefined);
  if (!requested) return null;

  const workflow = requiredFlag(argv, 'smithers-workflow');
  const evaluationCases = requiredFlag(argv, 'smithers-cases');
  const bitrouterConfig = requiredFlag(argv, 'bitrouter-config');
  const smithersArgsRaw = argv['smithers-arg'];
  const smithersArgs = smithersArgsRaw
    ? (Array.isArray(smithersArgsRaw)
        ? smithersArgsRaw
        : [smithersArgsRaw]
      ).map(String)
    : [];
  const minEvaluationCases = positiveInteger(
    argv['min-evaluation-cases'],
    4,
    'min-evaluation-cases',
  );
  const maxEvaluationCases = positiveInteger(
    argv['max-evaluation-cases'],
    4,
    'max-evaluation-cases',
  );
  if (maxEvaluationCases < minEvaluationCases) {
    throw new Error(
      '--max-evaluation-cases must be greater than or equal to --min-evaluation-cases',
    );
  }
  const strongRoute = route(
    argv['strong-route'],
    DEFAULT_SMITHERS_COST_POLICY.strong.route,
    'strong-route',
  );
  const economyRoute = route(
    argv['economy-route'],
    DEFAULT_SMITHERS_COST_POLICY.economy.route,
    'economy-route',
  );
  const costPolicy: SmithersCostPolicy = {
    strong: {
      ...strongRoute,
      rates: {
        uncachedInput: nonNegativeNumber(
          argv['strong-input-usd-per-million'],
          DEFAULT_SMITHERS_COST_POLICY.strong.rates.uncachedInput,
          'strong-input-usd-per-million',
        ),
        cacheRead: nonNegativeNumber(
          argv['strong-cache-read-usd-per-million'],
          DEFAULT_SMITHERS_COST_POLICY.strong.rates.cacheRead,
          'strong-cache-read-usd-per-million',
        ),
        cacheWrite: nonNegativeNumber(
          argv['strong-cache-write-usd-per-million'],
          DEFAULT_SMITHERS_COST_POLICY.strong.rates.cacheWrite,
          'strong-cache-write-usd-per-million',
        ),
        output: nonNegativeNumber(
          argv['strong-output-usd-per-million'],
          DEFAULT_SMITHERS_COST_POLICY.strong.rates.output,
          'strong-output-usd-per-million',
        ),
      },
    },
    economy: {
      ...economyRoute,
      reconciliationRates:
        DEFAULT_SMITHERS_COST_POLICY.economy.reconciliationRates,
    },
  };
  const provenancePaths = stringArray(argv['smithers-provenance-path']).map(
    (entry) => path.resolve(base.installDir, entry),
  );
  return {
    workflow: path.resolve(base.installDir, workflow),
    evaluationCases: path.resolve(base.installDir, evaluationCases),
    ...(optionalString(argv['smithers-training-cases'])
      ? {
          trainingCases: path.resolve(
            base.installDir,
            String(argv['smithers-training-cases']),
          ),
        }
      : {}),
    ...(optionalString(argv['smithers-private-data'])
      ? {
          privateDataSource: path.resolve(
            base.installDir,
            String(argv['smithers-private-data']),
          ),
        }
      : {}),
    provenancePaths,
    suite:
      optionalString(argv['smithers-suite']) ?? 'bitrouter-smithers-policy',
    outDir: base.outDir,
    bitrouterConfig: path.resolve(base.installDir, bitrouterConfig),
    bitrouterBin: executable(
      base.installDir,
      optionalString(argv['bitrouter-bin']) ?? 'bitrouter',
    ),
    smithersBin: executable(
      base.installDir,
      optionalString(argv['smithers-bin']) ?? 'smithers',
    ),
    smithersArgs,
    requestKey: optionalString(argv['request-key']),
    maxTrainingEpisodes: positiveInteger(
      argv['max-training-episodes'],
      1,
      'max-training-episodes',
    ),
    basePort: positiveInteger(argv['base-port'], 43_560, 'base-port'),
    minEvaluationCases,
    maxEvaluationCases,
    processTimeoutMs: positiveInteger(
      argv['process-timeout-ms'],
      1_800_000,
      'process-timeout-ms',
    ),
    thresholds: {
      maxQualityDrop: fraction(
        argv['max-quality-drop'],
        0.05,
        'max-quality-drop',
      ),
      minCostReduction: fraction(
        argv['min-cost-reduction'],
        0.2,
        'min-cost-reduction',
      ),
    },
    costPolicy,
    cloudBudgetMicroUsd: microUsdBudget(
      argv['max-cloud-debit-usd'],
      5,
      'max-cloud-debit-usd',
    ),
    cloudCaseBoundMicroUsd: microUsdBudget(
      argv['max-cloud-case-usd'],
      1,
      'max-cloud-case-usd',
    ),
  };
}
