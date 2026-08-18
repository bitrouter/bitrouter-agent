import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { diagnoseUserConfig } from './validate';
import { resolveBitrouterBin } from '../bitrouter-bin';

const hasBinary = resolveBitrouterBin() !== null;

const MINIMAL_CONFIG = `server:
  listen: "127.0.0.1:4356"
providers:
  openai: {}
inherit_defaults: true
`;

describe('diagnoseUserConfig', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'br-diag-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('is a no-op (not an error) when no bitrouter binary is installed', async () => {
    const d = await diagnoseUserConfig(dir, { PATH: '' });
    expect(d.ok).toBe(true);
    expect(d.binary).toBeNull();
    expect(d.warnings.join(' ')).toMatch(/No `bitrouter` binary/);
  });

  it('warns instead of failing when the user has no config yet', async () => {
    const d = await diagnoseUserConfig(dir);
    expect(d.ok).toBe(true);
    expect(d.configPath).toBeNull();
    if (hasBinary) expect(d.warnings.join(' ')).toMatch(/bitrouter init/);
  });

  it.skipIf(!hasBinary)('accepts a valid user config', async () => {
    await writeFile(path.join(dir, 'bitrouter.yaml'), MINIMAL_CONFIG, 'utf8');
    const d = await diagnoseUserConfig(dir);
    expect(d.errors).toEqual([]);
    expect(d.ok).toBe(true);
  });

  it.skipIf(!hasBinary)(
    'reports the line/column of a broken lock, which `config validate` alone does not',
    async () => {
      await writeFile(path.join(dir, 'bitrouter.yaml'), MINIMAL_CONFIG, 'utf8');
      await writeFile(
        path.join(dir, 'policy-lock.yaml'),
        'lockfileVersion: 1\npolicies:\n  auto:\n    tiers:\n      economy: [oops\n',
        'utf8',
      );
      const d = await diagnoseUserConfig(dir);
      expect(d.ok).toBe(false);
      const all = d.errors.join('\n');
      // `config validate` only says which file it choked on…
      expect(all).toMatch(/config validate: parsing policy lock/);
      // …while `policy check` — reachable only because the two run as a
      // conjunction, not a ladder — gives line and column.
      expect(all).toMatch(/policy check: .*line 5 column 16/s);
    },
  );

  it('never writes anything into the inspected directory', async () => {
    await writeFile(path.join(dir, 'bitrouter.yaml'), MINIMAL_CONFIG, 'utf8');
    const before = MINIMAL_CONFIG;
    await diagnoseUserConfig(dir);
    const { readFile, readdir } = await import('node:fs/promises');
    expect(await readFile(path.join(dir, 'bitrouter.yaml'), 'utf8')).toBe(
      before,
    );
    expect((await readdir(dir)).sort()).toEqual(['bitrouter.yaml']);
  });
});
