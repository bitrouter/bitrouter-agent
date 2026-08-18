import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PACKAGE_NAME = '@bitrouter/agent';

interface PackageJson {
  name?: string;
  version?: string;
  [k: string]: unknown;
}

function readPkg(p: string): PackageJson | undefined {
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as PackageJson;
  } catch {
    return undefined;
  }
}

/**
 * Walk up from a module location to this package's root — the directory whose
 * `package.json` declares our own name.
 *
 * Anchoring on the module's own URL (rather than a fixed `../..`) is what lets
 * one implementation serve every bundle: `dist/bin.js` sits one level below the
 * root, `dist/pi/extension.js` two, and under `tsx` the source runs from
 * `src/…`. Walking by *name* rather than by "first package.json found" is what
 * keeps an installed CLI from latching onto the consumer's package.json.
 */
export function resolvePackageRoot(
  fromUrl: string,
  read: (p: string) => PackageJson | undefined = readPkg,
): string {
  let dir = path.dirname(fileURLToPath(fromUrl));
  for (;;) {
    if (read(path.join(dir, 'package.json'))?.name === PACKAGE_NAME) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `could not locate the ${PACKAGE_NAME} package root above ${fileURLToPath(fromUrl)}`,
      );
    }
    dir = parent;
  }
}

/**
 * Our own published version, for `--version`.
 *
 * yargs' default `.version()` walks up from the *entry* looking for the nearest
 * package.json with a `version`. In an installed tree that finds the consumer's
 * package.json, so `npx @bitrouter/agent --version` printed `unknown` — invisible
 * in the repo, wrong for every real user. Resolving by package name fixes it.
 */
export function packageVersion(
  fromUrl: string,
  read: (p: string) => PackageJson | undefined = readPkg,
): string {
  const root = resolvePackageRoot(fromUrl, read);
  return read(path.join(root, 'package.json'))?.version ?? '0.0.0';
}

/** This package's own package.json (for declared metadata such as `bitrouter`). */
export function packageJson(
  fromUrl: string,
  read: (p: string) => PackageJson | undefined = readPkg,
): PackageJson {
  const root = resolvePackageRoot(fromUrl, read);
  return read(path.join(root, 'package.json')) ?? {};
}
