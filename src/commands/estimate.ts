import type { Command } from './command';
import { runCommand } from './run-command';

/** Savings estimate only (writes .bitrouter/analysis.json). */
export const estimateCommand: Command = {
  name: 'estimate',
  description:
    'Estimate the savings from routing this codebase through BitRouter',
  handler: (argv) => runCommand(argv, { yaml: false, audit: false }),
};
