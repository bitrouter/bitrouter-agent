import path from 'node:path';
import type { Arguments } from 'yargs';

/** Everything a run needs, resolved from argv + the environment. */
export interface RunConfig {
  /** The repository being analyzed (always the process cwd). */
  installDir: string;
  /** Where artifacts are written (defaults to installDir). */
  outDir: string;
  /** BitRouter target for the agent's own model. */
  target: 'local' | 'cloud';
  /** Optional explicit agent model id (e.g. `bitrouter/<id>`). */
  model?: string;
  /** Non-interactive: accept the consent disclosure, skip prompts. */
  yes: boolean;
  /** Force the offline static analyzer (no LLM, no code egress). */
  offline: boolean;
  /** Verbose logging. */
  debug: boolean;
}

export function resolveConfig(argv: Arguments): RunConfig {
  const installDir = process.cwd();
  const outDirArg = argv['out-dir'] as string | undefined;
  const outDir = outDirArg ? path.resolve(installDir, outDirArg) : installDir;
  return {
    installDir,
    outDir,
    target: (argv.target as 'local' | 'cloud') ?? 'local',
    model: argv.model ? String(argv.model) : undefined,
    yes: Boolean(argv.yes),
    offline: Boolean(argv.offline),
    debug: Boolean(argv.debug),
  };
}
