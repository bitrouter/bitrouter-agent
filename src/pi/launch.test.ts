import { describe, it, expect } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolveAgentDir, resolvePiCli } from './launch-lib';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

describe('bitrouter launcher (rebrand Layer 2)', () => {
  it('resolveAgentDir honors PI_CODING_AGENT_DIR, else defaults under ~/.bitrouter', () => {
    expect(resolveAgentDir({ PI_CODING_AGENT_DIR: '/custom/dir' })).toBe(
      '/custom/dir',
    );
    expect(resolveAgentDir({})).toBe(
      path.join(os.homedir(), '.bitrouter', 'agent'),
    );
  });

  it('resolvePiCli points at cli.js next to the pi package main', () => {
    const cli = resolvePiCli(() => '/pkgs/pi/dist/index.js');
    expect(cli).toBe(path.join('/pkgs/pi/dist', 'cli.js'));
  });

  it('package.json registers the bitrouter bin → dist/pi/launch.js', async () => {
    const pkg = JSON.parse(
      await readFile(path.join(root, 'package.json'), 'utf8'),
    ) as { bin?: Record<string, string> };
    expect(pkg.bin?.bitrouter).toBe('dist/pi/launch.js');
  });
});
