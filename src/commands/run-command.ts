import type { Arguments } from 'yargs';
import { resolveConfig } from '../config';
import { createConsoleUI } from '../ui';
import { runAnalysis, type Produce } from '../programs/run-analysis';

/** Shared handler body for init/audit/estimate — differ only in `produce`. */
export function runCommand(argv: Arguments, produce: Produce): void {
  void (async () => {
    const cfg = resolveConfig(argv);
    const ui = createConsoleUI({
      yes: cfg.yes,
      interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
    });
    try {
      const { artifacts, mode } = await runAnalysis(cfg, ui, produce);
      if (artifacts.length === 0) {
        process.stderr.write('\n✖ No artifacts produced.\n');
        process.exitCode = 1;
        return;
      }
      ui.success(`Done (${mode}). Wrote ${artifacts.length} artifact(s):`);
      process.stdout.write(artifacts.map((a) => `  ${a}`).join('\n') + '\n');
    } catch (e) {
      process.stderr.write(
        `\n✖ ${e instanceof Error ? e.message : String(e)}\n`,
      );
      process.exitCode = 1;
    }
  })();
}
