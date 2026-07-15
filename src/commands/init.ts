import type { Command } from './command';

/**
 * The default command: run the full analysis and produce all three artifacts.
 * M0 scaffold — the analysis spine is wired in M3/M5.
 */
export const initCommand: Command = {
  name: ['$0', 'init'],
  description:
    'Analyze this codebase and generate a BitRouter policy, audit, and savings estimate',
  examples: [['$0', 'Analyze the current directory and write artifacts']],
  handler: () => {
    process.stdout.write(
      'bitrouter-agent: analysis is not yet implemented (scaffold).\n' +
        'This will produce bitrouter.yaml, bitrouter-audit.md, and .bitrouter/analysis.json.\n',
    );
  },
};
