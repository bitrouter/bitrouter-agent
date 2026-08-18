#!/usr/bin/env -S npx tsx
/**
 * `bitrouter-smithers` — the reward-optimizer CLI.
 *
 * These flags used to hang off `bitrouter-agent optimize`, where they carried
 * `@smithers-orchestrator/agents` and `@ai-sdk/openai` (70% of a 538 MB install,
 * and the only native gyp modules in the tree) into every npx run of the
 * wizard. They live here now; the wizard's `optimize` is the observed-spend
 * report and nothing else.
 */
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { resolveConfig } from '@bitrouter/agent';
import { resolveSmithersOptimizeConfig } from './config';
import { runSmithersOptimization } from './supervisor';

const OPTIONS = {
  'out-dir': { describe: 'Directory to write artifacts into', type: 'string' },
  'bitrouter-config': {
    describe: 'Source bitrouter.yaml (read-only)',
    type: 'string',
  },
  'bitrouter-bin': { describe: 'BitRouter executable', type: 'string' },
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
  'smithers-private-data': { describe: 'Private data root', type: 'string' },
  'smithers-provenance-path': {
    describe: 'Provenance output path',
    type: 'string',
  },
  'smithers-suite': { describe: 'Stable Smithers suite id', type: 'string' },
  'smithers-bin': {
    describe: 'Smithers executable (default: smithers)',
    type: 'string',
  },
  'smithers-arg': {
    describe: 'Argument prepended before the Smithers eval subcommand',
    type: 'array',
  },
  'strong-route': {
    describe: 'Exact provider:model route used for the strong tier',
    type: 'string',
  },
  'economy-route': {
    describe: 'Exact provider:model route used for the economy tier',
    type: 'string',
  },
  'strong-input-usd-per-million': { type: 'number' },
  'strong-cache-read-usd-per-million': { type: 'number' },
  'strong-cache-write-usd-per-million': { type: 'number' },
  'strong-output-usd-per-million': { type: 'number' },
  'max-cloud-debit-usd': { type: 'number' },
  'max-cloud-case-usd': { type: 'number' },
  'request-key': { describe: 'Exact policy request key', type: 'string' },
  'max-training-episodes': { type: 'number' },
  'base-port': { type: 'number' },
  'min-evaluation-cases': { type: 'number' },
  'max-evaluation-cases': { type: 'number' },
  'max-quality-drop': { type: 'number' },
  'min-cost-reduction': { type: 'number' },
  'process-timeout-ms': { type: 'number' },
} as const;

export async function main(argvInput = hideBin(process.argv)): Promise<void> {
  const argv = await yargs(argvInput)
    .scriptName('bitrouter-smithers')
    .options(OPTIONS as never)
    .help()
    .parse();

  const cfg = resolveConfig(argv as never);
  const smithers = resolveSmithersOptimizeConfig(argv as never, cfg);
  if (!smithers) {
    process.stderr.write(
      '\n✖ Missing required Smithers inputs — see `bitrouter-smithers --help`.\n\n',
    );
    process.exitCode = 1;
    return;
  }
  process.stderr.write(
    'Smithers reward mode: source config and policy stay read-only; baseline, training database, traces, candidate, and holdout are isolated under --out-dir.\n',
  );
  const result = await runSmithersOptimization(smithers);
  for (const a of result.artifacts) process.stdout.write(`${a}\n`);
  process.stdout.write(
    result.accepted
      ? 'smithers-reward-accepted\n'
      : 'smithers-reward-rejected\n',
  );
  if (!result.accepted) {
    process.stderr.write(`${result.report.acceptanceFailures.join('; ')}\n`);
    process.exitCode = 2;
  }
}

void main();
