import type { Command } from './command';
import { runLauncher } from '../pi/launch-runner';

/**
 * Interactive BitRouter-branded chat session (read-only appliance).
 *
 * Formerly the separate `bitrouter` bin. Two bins made `npx @bitrouter/agent`
 * unresolvable, and the name collided with the router's own binary — see
 * `runLauncher`. Everything after `chat` is forwarded to pi verbatim.
 */
export const chatCommand: Command = {
  name: 'chat',
  description:
    'Start an interactive, read-only BitRouter session (forwards extra args to pi)',
  examples: [
    ['$0 chat', 'Start a branded read-only session'],
    ['$0 chat --skill paseo', 'Also load a skill outside the BitRouter family'],
  ],
  handler: (argv) => {
    // yargs puts the command token at _[0]; everything after it is forwarded.
    const positional = argv._.slice(1).map(String);
    const afterDoubleDash = Array.isArray(argv['--'])
      ? argv['--'].map(String)
      : [];
    runLauncher([...positional, ...afterDoubleDash], import.meta.url);
  },
};
