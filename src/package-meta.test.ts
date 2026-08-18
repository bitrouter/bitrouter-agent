import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolvePackageRoot, packageVersion } from './package-meta';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

describe('package-meta', () => {
  it('resolves our own root by package name, not the nearest package.json', () => {
    // A consumer's package.json sits *below* ours in an installed tree
    // (node_modules/@bitrouter/agent/dist/bin.js). Matching on name is what
    // stops us latching onto theirs.
    const fake = (p: string) => {
      if (
        p === path.join('/app', 'node_modules/@bitrouter/agent', 'package.json')
      )
        return { name: '@bitrouter/agent', version: '9.9.9' };
      if (p === path.join('/app', 'package.json'))
        return { name: 'someones-app' };
      return undefined;
    };
    const from = pathToFileURL(
      path.join('/app', 'node_modules/@bitrouter/agent/dist/bin.js'),
    ).href;
    expect(resolvePackageRoot(from, fake)).toBe(
      path.join('/app', 'node_modules/@bitrouter/agent'),
    );
    expect(packageVersion(from, fake)).toBe('9.9.9');
  });

  it('throws rather than guessing when our package root is absent', () => {
    const from = pathToFileURL('/nowhere/dist/bin.js').href;
    expect(() => resolvePackageRoot(from, () => undefined)).toThrow(
      /could not locate the @bitrouter\/agent package root/,
    );
  });

  it('reports the real published version (guards `--version` printing `unknown`)', async () => {
    const pkg = JSON.parse(
      await readFile(path.join(repoRoot, 'package.json'), 'utf8'),
    ) as { version: string };
    expect(packageVersion(import.meta.url)).toBe(pkg.version);
    expect(packageVersion(import.meta.url)).not.toBe('unknown');
  });
});
