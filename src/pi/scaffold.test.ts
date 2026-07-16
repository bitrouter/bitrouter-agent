import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

describe('package pi manifest (T-M0)', () => {
  it('declares the extension entry, skills dir, and pi-package keyword', async () => {
    const pkg = JSON.parse(
      await readFile(path.join(root, 'package.json'), 'utf8'),
    ) as {
      keywords?: string[];
      pi?: { extensions?: string[]; skills?: string[] };
    };
    expect(pkg.keywords).toContain('pi-package');
    expect(pkg.pi?.extensions).toContain('./dist/pi/extension.js');
    expect(pkg.pi?.skills).toContain('./skills');
  });

  it('resolves the extension source entry to a default-export factory', async () => {
    const mod = await import('./extension');
    expect(typeof mod.default).toBe('function');
    // The factory receives the ExtensionAPI.
    expect(mod.default.length).toBeGreaterThanOrEqual(1);
  });

  it('imports the built dist/pi/extension.js when present (post-build)', async () => {
    const dist = path.join(root, 'dist', 'pi', 'extension.js');
    if (!existsSync(dist)) return; // built by the gate before `pnpm test`
    const mod = await import(pathToFileURL(dist).href);
    expect(typeof mod.default).toBe('function');
  });
});
