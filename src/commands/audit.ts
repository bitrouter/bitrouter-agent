import type { Command } from './command';

/** Audit + estimate only (no yaml). M0 scaffold. */
export const auditCommand: Command = {
  name: 'audit',
  description: 'Audit the codebase and estimate savings (no policy file)',
  handler: () => {
    process.stdout.write(
      'bitrouter-agent audit: not yet implemented (scaffold).\n',
    );
  },
};
