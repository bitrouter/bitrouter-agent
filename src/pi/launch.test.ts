import { describe, it, expect } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  resolveAgentDir,
  resolvePiCli,
  resolveProviderExtension,
  buildPiArgs,
} from './launch-lib';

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

  it('resolveProviderExtension honors the BITROUTER_PI_EXTENSION override', () => {
    const resolve = () => {
      throw new Error('should not be called when overridden');
    };
    expect(
      resolveProviderExtension(resolve, '/repo', {
        BITROUTER_PI_EXTENSION: '/dev/bitrouter-pi/extensions/bitrouter.ts',
      }),
    ).toBe('/dev/bitrouter-pi/extensions/bitrouter.ts');
  });

  it('resolveProviderExtension resolves the package export when installed', () => {
    const resolve = (id: string) => {
      expect(id).toBe('@bitrouter/pi/extensions/bitrouter');
      return '/pkgs/bitrouter-pi/extensions/bitrouter.ts';
    };
    expect(resolveProviderExtension(resolve, '/repo', {})).toBe(
      '/pkgs/bitrouter-pi/extensions/bitrouter.ts',
    );
  });

  it('resolveProviderExtension falls back to a sibling checkout (main + worktree)', () => {
    const notInstalled = () => {
      throw new Error('not installed');
    };
    const mainRoot = '/Users/me/Code/bitrouter-agent';
    const mainSibling = path.resolve(
      mainRoot,
      '../bitrouter-pi-provider/extensions/bitrouter.ts',
    );
    expect(
      resolveProviderExtension(
        notInstalled,
        mainRoot,
        {},
        (p) => p === mainSibling,
      ),
    ).toBe(mainSibling);

    const wtRoot = '/Users/me/Code/bitrouter-agent/.claude/worktrees/wt';
    const wtSibling = path.resolve(
      wtRoot,
      '../../../../bitrouter-pi-provider/extensions/bitrouter.ts',
    );
    expect(
      resolveProviderExtension(
        notInstalled,
        wtRoot,
        {},
        (p) => p === wtSibling,
      ),
    ).toBe(wtSibling);
  });

  it('resolveProviderExtension returns undefined when nothing is found', () => {
    expect(
      resolveProviderExtension(
        () => {
          throw new Error('not installed');
        },
        '/repo',
        {},
        () => false,
      ),
    ).toBeUndefined();
  });

  it('buildPiArgs loads the provider extension before the agent extension', () => {
    expect(
      buildPiArgs('/cli.js', '/agent/ext.js', '/pi/ext.ts', ['--foo', 'bar']),
    ).toEqual([
      '/cli.js',
      '-e',
      '/pi/ext.ts',
      '-e',
      '/agent/ext.js',
      '--foo',
      'bar',
    ]);
  });

  it('buildPiArgs falls back to the agent extension alone when unresolved', () => {
    expect(buildPiArgs('/cli.js', '/agent/ext.js', undefined, [])).toEqual([
      '/cli.js',
      '-e',
      '/agent/ext.js',
    ]);
  });
});
