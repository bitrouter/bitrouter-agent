import path from 'node:path';
import type { Arguments } from 'yargs';
import type { RunConfig } from '../config';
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
    20,
    'min-evaluation-cases',
  );
  const maxEvaluationCases = positiveInteger(
    argv['max-evaluation-cases'],
    30,
    'max-evaluation-cases',
  );
  if (maxEvaluationCases < minEvaluationCases) {
    throw new Error(
      '--max-evaluation-cases must be greater than or equal to --min-evaluation-cases',
    );
  }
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
  };
}
