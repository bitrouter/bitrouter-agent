import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveBitrouterBin } from '../bitrouter-bin';

const pexec = promisify(execFile);

/**
 * Resolves the BitRouter endpoint the agent's own model is routed through.
 *
 * Self-hosted only — BitRouter Cloud is out of scope for v1, so there is no
 * `cloud` mode and no hardcoded cloud endpoint. The local endpoint is not
 * hardcoded either; it is resolved in order:
 *
 *  1. `BITROUTER_BASE_URL`
 *  2. `bitrouter status` (JSON) — `running !== true` fails fast, and a
 *     `0.0.0.0` listen host is rewritten to `127.0.0.1`
 *  3. `http://127.0.0.1:4356/v1` when no binary is installed
 */
export interface Target {
  mode: 'local';
  /** Base URL including the `/v1` suffix. */
  baseUrl: string;
  /** A `brvk_` key for local key-auth; flows unconditionally when set. */
  apiKey?: string;
  authHeader: boolean;
  /** Which rule produced {@link baseUrl}. */
  source: 'env' | 'status' | 'default';
}

export const LOCAL_DEFAULT = 'http://127.0.0.1:4356/v1';

/** BitRouter is installed but no daemon is answering. */
export class BitrouterStoppedError extends Error {
  constructor(detail?: string) {
    super(
      `BitRouter is installed but not running — run \`bitrouter start\`.${
        detail ? ` (${detail})` : ''
      }`,
    );
    this.name = 'BitrouterStoppedError';
  }
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * The daemon serves only `/v1/*` — the bare root 404s — so a base URL without
 * the suffix produces a misleading "could not reach BitRouter" instead of an
 * obvious configuration error. Add it when the caller left it off.
 */
export function ensureV1(url: string): string {
  const base = stripTrailingSlash(url);
  return /\/v\d+$/.test(base) ? base : `${base}/v1`;
}

/** `0.0.0.0:4356` / `[::]:4356` → a URL we can actually connect to. */
export function baseUrlFromListen(listen: string): string {
  const trimmed = listen.trim().replace(/^https?:\/\//, '');
  const m = /^(.*):(\d+)$/.exec(trimmed);
  const host = m ? m[1] : trimmed;
  const port = m ? m[2] : '4356';
  const bare = host.replace(/^\[|\]$/g, '');
  const reachable =
    bare === '0.0.0.0' || bare === '::' || bare === '' ? '127.0.0.1' : bare;
  const hostPart = reachable.includes(':') ? `[${reachable}]` : reachable;
  return `http://${hostPart}:${port}/v1`;
}

interface StatusJson {
  running?: boolean;
  listen?: string;
  address?: string;
  error?: { message?: string; context?: string[] };
}

async function readStatus(
  bin: string,
  cwd: string,
): Promise<StatusJson | null> {
  try {
    const { stdout } = await pexec(bin, ['status', '--json'], { cwd });
    return JSON.parse(stdout) as StatusJson;
  } catch (e) {
    // The CLI reports daemon-down as JSON on a non-zero exit too; parse what we
    // can so the caller distinguishes "stopped" from "no binary".
    const err = e as { stdout?: string; stderr?: string };
    for (const stream of [err.stdout, err.stderr]) {
      if (!stream) continue;
      try {
        return JSON.parse(stream) as StatusJson;
      } catch {
        // not JSON — fall through
      }
    }
    // A non-zero exit with no parseable JSON is the CLI's way of saying the
    // control socket did not answer.
    return { running: false };
  }
}

export interface ResolveTargetOptions {
  env?: NodeJS.ProcessEnv;
  /** Directory whose `bitrouter.yaml` locates the control socket. */
  cwd?: string;
}

export async function resolveTarget(
  opts: ResolveTargetOptions = {},
): Promise<Target> {
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? process.cwd();
  const apiKey = env.BITROUTER_API_KEY;
  const wrap = (baseUrl: string, source: Target['source']): Target => ({
    mode: 'local',
    baseUrl,
    apiKey,
    authHeader: Boolean(apiKey),
    source,
  });

  if (env.BITROUTER_BASE_URL) {
    return wrap(ensureV1(env.BITROUTER_BASE_URL), 'env');
  }

  const bin = resolveBitrouterBin(env);
  if (!bin) return wrap(LOCAL_DEFAULT, 'default');

  const status = await readStatus(bin, cwd);
  if (status === null) {
    // The binary answered with something we could not parse. That is not the
    // same as "not running" — say so, and fall back to the loopback default
    // rather than asserting a daemon state we did not observe.
    return wrap(LOCAL_DEFAULT, 'default');
  }
  if (status.running !== true) {
    const detail =
      status.error?.context?.[0] ?? status.error?.message ?? undefined;
    throw new BitrouterStoppedError(detail);
  }
  const listen = status.listen ?? status.address;
  return wrap(listen ? baseUrlFromListen(listen) : LOCAL_DEFAULT, 'status');
}
