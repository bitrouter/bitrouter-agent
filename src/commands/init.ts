import type { Command } from './command';
import { resolveConfig } from '../config';
import { runAnalysis } from '../programs/run-analysis';

/**
 * The default command: run the analysis and produce the artifacts. M3 wires the
 * YAML phase; audit + estimate phases are added in M4/M5.
 */
export const initCommand: Command = {
  name: ['$0', 'init'],
  description:
    'Analyze this codebase and generate a BitRouter policy, audit, and savings estimate',
  examples: [['$0', 'Analyze the current directory and write artifacts']],
  handler: (argv) => {
    void (async () => {
      const cfg = resolveConfig(argv);
      try {
        const { artifacts } = await runAnalysis(cfg);
        if (artifacts.length === 0) {
          process.stdout.write('\nNo artifacts were produced.\n');
          process.exitCode = 1;
          return;
        }
        process.stdout.write(
          `\nWrote ${artifacts.length} artifact(s):\n${artifacts
            .map((a) => `  ${a}`)
            .join('\n')}\n`,
        );
      } catch (e) {
        process.stderr.write(
          `\n✖ ${e instanceof Error ? e.message : String(e)}\n`,
        );
        process.exitCode = 1;
      }
    })();
  },
};
