import type { Command } from './command';

/** Savings estimate only. M0 scaffold. */
export const estimateCommand: Command = {
  name: 'estimate',
  description:
    'Estimate the savings from routing this codebase through BitRouter',
  handler: () => {
    process.stdout.write(
      'bitrouter-agent estimate: not yet implemented (scaffold).\n',
    );
  },
};
