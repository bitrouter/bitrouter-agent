import type { Command } from './command';
import { runOptimizeCommand } from './run-command';

/**
 * Observed (T1) policy tightening. Reads the BitRouter daemon's local metering
 * DB (`bitrouter.db`) and emits an observed report + a proposed
 * `bitrouter.optimized.yaml`. Degrades to the cold-start rate card when there
 * is not enough metered traffic yet.
 */
export const optimizeCommand: Command = {
  name: 'optimize',
  description: 'Tighten observed policy or supervise Smithers reward training',
  options: {
    'smithers-workflow': {
      describe: 'Smithers workflow .tsx to evaluate and optimize',
      type: 'string',
    },
    'smithers-cases': {
      describe: 'Fixed Smithers holdout cases used for baseline and candidate',
      type: 'string',
    },
    'smithers-training-cases': {
      describe: 'Smithers training cases (defaults to --smithers-cases)',
      type: 'string',
    },
    'smithers-suite': {
      describe: 'Stable Smithers suite id',
      type: 'string',
    },
    'smithers-bin': {
      describe: 'Smithers executable (default: smithers)',
      type: 'string',
    },
    'smithers-arg': {
      array: true,
      describe: 'Argument prepended before the Smithers eval subcommand',
      type: 'string',
    },
    'bitrouter-config': {
      describe: 'Source bitrouter.yaml (read-only)',
      type: 'string',
    },
    'bitrouter-bin': {
      describe: 'PR #717-compatible BitRouter executable',
      type: 'string',
    },
    'request-key': {
      describe:
        'Exact policy request key to train (default: deterministic baseline selection)',
      type: 'string',
    },
    'max-training-episodes': {
      default: 1,
      describe: 'Maximum Smithers reward-training episodes',
      type: 'number',
    },
    'base-port': {
      default: 43_560,
      describe: 'First of three isolated localhost BitRouter ports',
      type: 'number',
    },
    'min-evaluation-cases': {
      default: 20,
      describe: 'Minimum fixed holdout cases',
      type: 'number',
    },
    'max-evaluation-cases': {
      default: 30,
      describe: 'Maximum fixed holdout cases',
      type: 'number',
    },
    'max-quality-drop': {
      default: 0.05,
      describe: 'Maximum absolute holdout pass-rate drop',
      type: 'number',
    },
    'min-cost-reduction': {
      default: 0.2,
      describe: 'Minimum cost-per-success reduction',
      type: 'number',
    },
    'process-timeout-ms': {
      default: 1_800_000,
      describe: 'Timeout for each supervised process',
      type: 'number',
    },
  },
  examples: [
    ['$0 optimize', 'Read bitrouter.db and propose a tightened policy'],
    ['$0 optimize --since 7', 'Use the last 7 days of metered traffic'],
    [
      '$0 optimize --smithers-workflow eval.tsx --smithers-cases cases.jsonl --bitrouter-config bitrouter.yaml --out-dir artifacts',
      'Train a frozen policy candidate from Smithers terminal rewards',
    ],
  ],
  handler: (argv) => runOptimizeCommand(argv),
};
