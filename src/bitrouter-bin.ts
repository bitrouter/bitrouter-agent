import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Locate the real `bitrouter` binary by resolving PATH ourselves instead of
 * letting `execFile('bitrouter', …)` do it.
 *
 * Two reasons this cannot go through PATH:
 *  - inside every `npx` run npm prepends its own bin directory to PATH, so a
 *    package that also declared a `bitrouter` bin would shadow the router;
 *  - `node_modules/.bin` shims generally are not the user's router.
 *
 * `BITROUTER_BIN` wins when set, so tests and unusual installs can point at an
 * explicit build. Returns `null` when no binary is installed.
 */
export function resolveBitrouterBin(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.BITROUTER_BIN?.trim();
  if (explicit) return isExecutable(explicit) ? explicit : null;

  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    // Skip package-manager shim directories (npx prepends one of these).
    if (/node_modules[\\/]\.bin$/.test(dir)) continue;
    const candidate = path.join(dir, 'bitrouter');
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

function isExecutable(p: string): boolean {
  try {
    if (!existsSync(p)) return false;
    const st = statSync(p);
    return st.isFile() && (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}
