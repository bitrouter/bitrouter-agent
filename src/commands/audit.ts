import type { Command } from './command';
import { runCommand } from './run-command';

/** Audit + estimate only (writes bitrouter-audit.md + .bitrouter/analysis.json). */
export const auditCommand: Command = {
  name: 'audit',
  description: 'Audit the codebase and estimate savings (no policy file)',
  handler: (argv) => runCommand(argv, { yaml: false, audit: true }),
};
