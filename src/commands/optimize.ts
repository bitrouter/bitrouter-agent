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
  description:
    'Tighten the routing policy from real metered traffic (observed spend + policy diff)',
  examples: [
    ['$0 optimize', 'Read bitrouter.db and propose a tightened policy'],
    ['$0 optimize --since 7', 'Use the last 7 days of metered traffic'],
  ],
  handler: (argv) => runOptimizeCommand(argv),
};
