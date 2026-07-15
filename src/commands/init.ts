import type { Command } from './command';
import { runCommand } from './run-command';

/** The default command: full analysis → all three artifacts. */
export const initCommand: Command = {
  name: ['$0', 'init'],
  description:
    'Analyze this codebase and generate a BitRouter policy, audit, and savings estimate',
  examples: [['$0', 'Analyze the current directory and write artifacts']],
  handler: (argv) => runCommand(argv, { yaml: true, audit: true }),
};
