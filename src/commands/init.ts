import type { Command } from './command';
import { runInitCommand } from './run-command';

/**
 * The default command: full cold-start analysis (policy, audit, estimate), and
 * a silent upgrade to observed numbers when a populated `bitrouter.db` is found.
 */
export const initCommand: Command = {
  name: ['$0', 'init'],
  description:
    'Analyze this codebase and write an audit plus the BitRouter commands to run',
  examples: [['$0', 'Analyze the current directory and write artifacts']],
  handler: (argv) => runInitCommand(argv),
};
