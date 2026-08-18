import type { Command } from './command';
import { runOptimizeCommand } from './run-command';

/**
 * Observed (T1) policy tightening. Reads the BitRouter daemon's local metering
 * DB (`bitrouter.db`) and emits an observed report plus the analysis.json
 * observed patch. It authors no routing config. Degrades to the cold-start rate
 * card when there is not enough metered traffic yet.
 */
export const optimizeCommand: Command = {
  name: 'optimize',
  description: 'Report observed routing spend from real metered traffic',
  // Every option this command used to declare — `--bitrouter-config`,
  // `--strong-route`, `--max-cloud-debit-usd`, `--max-training-episodes` and
  // the rest — was consumed only by the Smithers reward supervisor, which is
  // now its own package. The observed path reads the global `--db`,
  // `--since`, `--min-requests` and `--out-dir`.
  examples: [
    ['$0 optimize', 'Read bitrouter.db and report observed spend'],
    ['$0 optimize --since 7', 'Use the last 7 days of metered traffic'],
  ],
  handler: (argv) => runOptimizeCommand(argv),
};
