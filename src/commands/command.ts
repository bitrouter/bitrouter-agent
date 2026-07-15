import type { Arguments, Argv, CommandModule, Options } from 'yargs';

/**
 * A CLI command. Adapted from the @posthog/wizard command framework, trimmed to
 * what bitrouter-agent needs (no nested children / interactive pickers in v1).
 */
export interface Command {
  /** Yargs command name. Use `['$0', 'init']` for the default command. */
  name: string | readonly string[];
  description: string;
  /** Flags exposed by this command (same shape as yargs `.options()`). */
  options?: Record<string, Options>;
  /** `--help` examples. */
  examples?: ReadonlyArray<readonly [string, string]>;
  /**
   * Called by yargs when the command matches. Wrap async work in
   * `void (async () => { ... })()` — yargs does not await.
   */
  handler?: (argv: Arguments) => void;
}

export function toCommandModule(cmd: Command): CommandModule {
  return {
    command: cmd.name as string | readonly string[],
    describe: cmd.description,
    builder: (y: Argv) => {
      let next = cmd.options ? y.options(cmd.options) : y;
      for (const [usage, description] of cmd.examples ?? []) {
        next = next.example(usage, description);
      }
      return next;
    },
    handler: (argv: Arguments) => {
      (cmd.handler ?? (() => undefined))(argv);
    },
  };
}
