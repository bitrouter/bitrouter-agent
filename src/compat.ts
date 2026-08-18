import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import semver from 'semver';
import { resolveBitrouterBin } from './bitrouter-bin';
import { packageJson, packageVersion } from './package-meta';

const pexec = promisify(execFile);

/** The BitRouter release range this wizard's advice is written against. */
export function supportedRange(metaUrl: string): string {
  const declared = (
    packageJson(metaUrl) as { bitrouter?: { supportedRange?: string } }
  ).bitrouter?.supportedRange;
  return declared ?? '*';
}

export interface CompatReport {
  /** The detected router version, or null when no binary is installed. */
  detected: string | null;
  /** The range this build targets. */
  range: string;
  /** null when nothing was detected — never a failure, only a warning. */
  inRange: boolean | null;
  /** Human-readable line; empty when everything is in range. */
  warning: string;
}

/** Parse `bitrouter 1.0.0-alpha.26` → `1.0.0-alpha.26`. */
export function parseVersion(stdout: string): string | null {
  const m = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(stdout);
  return m ? m[1] : null;
}

/**
 * Detect the installed router and compare it to `supportedRange`. The offline
 * path is the product, so an absent or out-of-range binary WARNS — it never
 * fails the run.
 */
export async function checkCompat(
  metaUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CompatReport> {
  const range = supportedRange(metaUrl);
  const bin = resolveBitrouterBin(env);
  if (!bin) {
    return {
      detected: null,
      range,
      inRange: null,
      warning: `No \`bitrouter\` binary found — the commands in this audit target ${range}. Install it with \`brew install bitrouter/tap/bitrouter\` or \`npm i -g bitrouter\`.`,
    };
  }
  let detected: string | null = null;
  try {
    const { stdout } = await pexec(bin, ['--version']);
    detected = parseVersion(stdout);
  } catch {
    detected = null;
  }
  if (!detected) {
    return {
      detected: null,
      range,
      inRange: null,
      warning: `Could not read a version from \`${bin} --version\` — the commands in this audit target ${range}.`,
    };
  }
  const inRange = semver.satisfies(detected, range, {
    includePrerelease: true,
  });
  return {
    detected,
    range,
    inRange,
    warning: inRange
      ? ''
      : `Detected bitrouter ${detected}, which is outside the range this wizard targets (${range}). The commands below may differ — verify against \`bitrouter --help\`.`,
  };
}

/** `generated-by` value for the audit header. */
export function generatedBy(metaUrl: string): string {
  return `bitrouter-agent ${packageVersion(metaUrl)}`;
}
