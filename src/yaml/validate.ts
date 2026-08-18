import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolveBitrouterBin } from '../bitrouter-bin';

const pexec = promisify(execFile);

/**
 * A DIAGNOSTIC over the USER's existing BitRouter config.
 *
 * The wizard authors no routing config, so there is nothing of ours left to
 * validate. What remains useful is inspecting what the user already has and
 * reporting problems, using the real parser.
 *
 * Two things this deliberately does NOT do:
 *  - it does not call `bitrouter` through PATH (npx prepends its own bin dir);
 *    the binary is resolved by path first;
 *  - it does not treat the subcommand ladder as a fall-through. `config
 *    validate` and `policy check` are run as a CONJUNCTION: a bad lock makes
 *    `config validate` report only `parsing policy lock <path>`, while
 *    `policy check` gives line and column. Appending the second after the first
 *    would be unreachable if the ladder stopped at the first failure.
 */
export interface Diagnostic {
  /** No problems found in what we could check. */
  ok: boolean;
  /** The resolved binary, or null when BitRouter is not installed. */
  binary: string | null;
  /** The user's `bitrouter.yaml`, when one exists. */
  configPath: string | null;
  /** The user's `policy-lock.yaml`, when one exists. */
  lockPath: string | null;
  errors: string[];
  warnings: string[];
}

interface CliJson {
  valid?: boolean;
  errors?: string[];
  error?: { message?: string; context?: string[] };
}

/** The CLI reports failures as JSON on stdout and often still exits 0. */
async function runJson(
  bin: string,
  args: string[],
  cwd: string,
): Promise<CliJson | null> {
  try {
    const { stdout } = await pexec(bin, args, { cwd });
    return JSON.parse(stdout) as CliJson;
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    for (const stream of [err.stdout, err.stderr]) {
      if (!stream) continue;
      try {
        return JSON.parse(stream) as CliJson;
      } catch {
        // not JSON
      }
    }
    return null;
  }
}

function problemsOf(res: CliJson | null, label: string): string[] {
  if (!res) return [];
  const out: string[] = [];
  if (res.valid === false) out.push(...(res.errors ?? [`${label} failed`]));
  if (res.error) {
    const ctx = res.error.context?.length
      ? ` [${res.error.context.join('; ')}]`
      : '';
    out.push(`${res.error.message ?? `${label} failed`}${ctx}`);
  }
  return out.map((m) => `${label}: ${m}`);
}

/**
 * Inspect the user's config in `dir` and report what is wrong with it.
 * Returns `ok: true` with an explanatory warning when nothing can be checked
 * (no binary, or no config yet) — an absent router is not an error here.
 */
export async function diagnoseUserConfig(
  dir: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Diagnostic> {
  const configPath = existsSync(path.join(dir, 'bitrouter.yaml'))
    ? path.join(dir, 'bitrouter.yaml')
    : null;
  const lockPath = existsSync(path.join(dir, 'policy-lock.yaml'))
    ? path.join(dir, 'policy-lock.yaml')
    : null;
  const binary = resolveBitrouterBin(env);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!binary) {
    warnings.push(
      'No `bitrouter` binary found — skipped config diagnostics. Install it to have your config checked by the real parser.',
    );
    return { ok: true, binary, configPath, lockPath, errors, warnings };
  }
  if (!configPath) {
    warnings.push(
      'No `bitrouter.yaml` in this directory — run `bitrouter init` to create one.',
    );
    return { ok: true, binary, configPath, lockPath, errors, warnings };
  }

  // Conjunction, not a ladder: both run, both contribute.
  const [cfg, pol] = await Promise.all([
    runJson(binary, ['config', 'validate', '-c', configPath], dir),
    runJson(binary, ['policy', 'check', '-c', configPath], dir),
  ]);
  errors.push(...problemsOf(cfg, 'config validate'));
  errors.push(...problemsOf(pol, 'policy check'));

  return {
    ok: errors.length === 0,
    binary,
    configPath,
    lockPath,
    errors,
    warnings,
  };
}
