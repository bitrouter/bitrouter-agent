import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import type { Argv } from 'yargs';
import { toCommandModule, type Command } from './commands/command';
import { DEFAULT_WINDOW_DAYS, MIN_REQUESTS } from './telemetry/index';

/** Global options applied to every command; also read from `BITROUTER_AGENT_*`. */
export const GLOBAL_OPTIONS = {
  'out-dir': {
    describe: 'Directory to write artifacts into (default: cwd)',
    type: 'string' as const,
  },
  model: {
    describe: 'BitRouter-routed model id for the agent (e.g. bitrouter/<id>)',
    type: 'string' as const,
  },
  target: {
    describe: 'BitRouter target',
    choices: ['local', 'cloud'] as const,
    default: 'local' as const,
    type: 'string' as const,
  },
  yes: {
    describe: 'Non-interactive: accept the consent disclosure and skip prompts',
    type: 'boolean' as const,
    default: false,
  },
  offline: {
    describe: 'Force the offline static analyzer (no LLM, no code egress)',
    type: 'boolean' as const,
    default: false,
  },
  debug: {
    describe: 'Verbose logging',
    type: 'boolean' as const,
    default: false,
  },
  db: {
    describe:
      'Observed mode: metering DB path or url (default: from bitrouter.yaml, else ./bitrouter.db)',
    type: 'string' as const,
  },
  since: {
    describe: 'Observed mode: lookback window in days',
    type: 'number' as const,
    default: DEFAULT_WINDOW_DAYS,
  },
  'min-requests': {
    describe: 'Observed mode: minimum metered requests to trust the estimate',
    type: 'number' as const,
    default: MIN_REQUESTS,
  },
};

export class Wizard {
  private cli: Argv;

  private constructor() {
    this.cli = yargs(hideBin(process.argv))
      .scriptName('bitrouter-agent')
      .env('BITROUTER_AGENT')
      .options(GLOBAL_OPTIONS)
      .strictCommands()
      .fail((msg: string | null, err: Error | undefined) => {
        const text = msg || err?.message || 'Invalid arguments';
        process.stderr.write(
          `\n✖ ${text}\n  Run \`bitrouter-agent --help\` to see commands.\n\n`,
        );
        process.exit(1);
      })
      .help()
      .alias('help', 'h')
      .version()
      .alias('version', 'v');
  }

  static use(...cmds: Command[]): Wizard {
    return new Wizard().use(...cmds);
  }

  use(...cmds: Command[]): this {
    for (const cmd of cmds) this.cli = this.cli.command(toCommandModule(cmd));
    return this;
  }

  init(): void {
    void this.cli.wrap(process.stdout.isTTY ? this.cli.terminalWidth() : 80)
      .argv;
  }
}
