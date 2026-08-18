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
  buildLaunchArgs,
  discoverBrandedSkillDirs,
  isBrandedSkillName,
  readSkillName,
  readPersistentSkills,
  APPLIANCE_EXCLUDED_TOOLS,
  type SkillFs,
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

  // Rewritten (was: "package.json registers the bitrouter bin → dist/pi/launch.js").
  // That bin is gone: two bins with different targets make `npx @bitrouter/agent`
  // unresolvable, and the name `bitrouter` collides with the router's own npm
  // package and Homebrew binary — the binary this very package shells out to for
  // config validation. The launcher is now `bitrouter-agent chat`.
  it('package.json declares exactly one bin, and never shadows `bitrouter`', async () => {
    const pkg = JSON.parse(
      await readFile(path.join(root, 'package.json'), 'utf8'),
    ) as { bin?: Record<string, string> };
    expect(pkg.bin).toEqual({ 'bitrouter-agent': 'dist/bin.js' });
    expect(Object.keys(pkg.bin ?? {})).not.toContain('bitrouter');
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

  it('buildPiArgs loads the provider extension before the agent extension, then the appliance lock, then user args', () => {
    expect(
      buildPiArgs('/cli.js', '/agent/ext.js', '/pi/ext.ts', ['--foo', 'bar']),
    ).toEqual([
      '/cli.js',
      '-e',
      '/pi/ext.ts',
      '-e',
      '/agent/ext.js',
      '--exclude-tools',
      'edit,write,bash',
      '--foo',
      'bar',
    ]);
  });

  it('buildPiArgs injects the product identity and skill lock when supplied', () => {
    const args = buildPiArgs('/cli.js', '/agent/ext.js', undefined, [], {
      systemPrompt: 'BE BITROUTER',
      skillArgs: ['--no-skills', '--skill', '/pkg/skills/bitrouter'],
    });
    const sp = args.indexOf('--system-prompt');
    expect(sp).toBeGreaterThan(-1);
    expect(args[sp + 1]).toBe('BE BITROUTER');
    expect(args).toContain('--no-skills');
    expect(args.slice(args.indexOf('--no-skills'))).toEqual([
      '--no-skills',
      '--skill',
      '/pkg/skills/bitrouter',
    ]);
  });

  it('buildPiArgs always excludes the mutating built-ins (read-only appliance)', () => {
    const args = buildPiArgs('/cli.js', '/agent/ext.js', undefined, []);
    const i = args.indexOf('--exclude-tools');
    expect(i).toBeGreaterThan(-1);
    expect(args[i + 1]).toBe(APPLIANCE_EXCLUDED_TOOLS.join(','));
    expect(APPLIANCE_EXCLUDED_TOOLS).toEqual(['edit', 'write', 'bash']);
  });

  it('buildPiArgs falls back to the agent extension alone when unresolved', () => {
    expect(buildPiArgs('/cli.js', '/agent/ext.js', undefined, [])).toEqual([
      '/cli.js',
      '-e',
      '/agent/ext.js',
      '--exclude-tools',
      'edit,write,bash',
    ]);
  });
});

describe('skill name helpers', () => {
  it('readSkillName pulls the name from front-matter (quotes/spacing tolerated)', () => {
    expect(readSkillName('---\nname: bitrouter\n---\n# body')).toBe(
      'bitrouter',
    );
    expect(
      readSkillName('---\ndescription: x\nname:  "bitrouter-pi" \n---'),
    ).toBe('bitrouter-pi');
    expect(readSkillName('---\ndescription: x\n---')).toBeUndefined();
    expect(readSkillName('no front-matter here')).toBeUndefined();
  });

  it('isBrandedSkillName matches the bitrouter family only', () => {
    expect(isBrandedSkillName('bitrouter')).toBe(true);
    expect(isBrandedSkillName('bitrouter-pi')).toBe(true);
    expect(isBrandedSkillName('bitrouter-cloud')).toBe(true);
    expect(isBrandedSkillName('paseo')).toBe(false);
    expect(isBrandedSkillName('bitrouterizer')).toBe(false); // prefix, not substring
  });
});

/** In-memory {@link SkillFs} from a dir→subdirs map and a file→content map. */
function fakeFs(
  dirs: Record<string, string[]> = {},
  files: Record<string, string> = {},
): SkillFs {
  return {
    exists: (p) => p in files || p in dirs,
    readDir: (p) => dirs[p] ?? [],
    readFile: (p) => files[p],
  };
}

/** Front-matter for a skill declaring `name`. */
const skillMd = (name: string): string => `---\nname: ${name}\n---\n`;

describe('bitrouter launcher — skill lock (bitrouter-family auto-load + opt-in)', () => {
  const bundledRoot = path.join('/pkg', 'skills');
  const bundledBitrouter = path.join(bundledRoot, 'bitrouter');

  const base = {
    piCli: '/cli.js',
    agentExtension: '/agent/ext.js',
    providerExtension: undefined as string | undefined,
    packageRoot: '/pkg',
    agentDir: '/cfg',
    forwardArgs: [] as string[],
    systemPrompt: 'IDENTITY',
    cwd: '/work',
    home: '/home/me',
    // default fs: only the bundled bitrouter skill exists.
    fs: fakeFs(
      { [bundledRoot]: ['bitrouter'] },
      { [path.join(bundledBitrouter, 'SKILL.md')]: skillMd('bitrouter') },
    ),
  };

  const skillPaths = (args: string[]): string[] =>
    args.flatMap((a, i) => (args[i - 1] === '--skill' ? [a] : []));

  it('discoverBrandedSkillDirs keeps bitrouter-family names, drops others, dedupes by name', () => {
    const rootA = '/a';
    const rootB = '/b';
    const dirs = {
      [rootA]: ['bitrouter', 'bitrouter-pi', 'paseo'],
      [rootB]: ['bitrouter'],
    };
    const files = {
      [path.join(rootA, 'bitrouter', 'SKILL.md')]: skillMd('bitrouter'),
      [path.join(rootA, 'bitrouter-pi', 'SKILL.md')]: skillMd('bitrouter-pi'),
      [path.join(rootA, 'paseo', 'SKILL.md')]: skillMd('paseo'),
      [path.join(rootB, 'bitrouter', 'SKILL.md')]: skillMd('bitrouter'),
    };
    // rootA wins the bitrouter name over rootB's copy.
    expect(
      discoverBrandedSkillDirs([rootA, rootB], fakeFs(dirs, files)),
    ).toEqual([
      path.join(rootA, 'bitrouter'),
      path.join(rootA, 'bitrouter-pi'),
    ]);
  });

  it('by default auto-loads the bundled bitrouter skill and disables discovery', () => {
    const args = buildLaunchArgs(base);
    expect(args).toContain('--no-skills');
    expect(skillPaths(args)).toEqual([bundledBitrouter]);
  });

  it('auto-loads the provider bitrouter-pi skill by name (distinct, no collision)', () => {
    const provRoot = path.resolve('/prov/extensions', '..', 'skills');
    const args = buildLaunchArgs({
      ...base,
      providerExtension: '/prov/extensions/bitrouter.ts',
      fs: fakeFs(
        { [bundledRoot]: ['bitrouter'], [provRoot]: ['bitrouter'] },
        {
          [path.join(bundledBitrouter, 'SKILL.md')]: skillMd('bitrouter'),
          [path.join(provRoot, 'bitrouter', 'SKILL.md')]:
            skillMd('bitrouter-pi'),
        },
      ),
    });
    expect(skillPaths(args)).toEqual([
      bundledBitrouter,
      path.join(provRoot, 'bitrouter'),
    ]);
  });

  it('a forwarded --skill <path> accumulates onto the allowlist (free pass-through)', () => {
    const args = buildLaunchArgs({
      ...base,
      forwardArgs: ['--skill', '/abs/custom', '--foo'],
    });
    expect(skillPaths(args)).toEqual([bundledBitrouter, '/abs/custom']);
    expect(args[args.length - 1]).toBe('--foo');
  });

  it('resolves a bare --skill <name> against ~/.agents/skills (bare-name nicety)', () => {
    const paseo = path.join('/home/me', '.agents', 'skills', 'paseo');
    const args = buildLaunchArgs({
      ...base,
      fs: fakeFs(
        { [bundledRoot]: ['bitrouter'] },
        {
          [path.join(bundledBitrouter, 'SKILL.md')]: skillMd('bitrouter'),
          [paseo]: 'exists', // make fs.exists(paseo) true
        },
      ),
      forwardArgs: ['--skill', 'paseo'],
    });
    expect(skillPaths(args)).toEqual([bundledBitrouter, paseo]);
  });

  it('expands persistent bitrouter.skills from settings.json (names + paths)', () => {
    const twitter = path.join('/home/me', '.agents', 'skills', 'twitter');
    const args = buildLaunchArgs({
      ...base,
      fs: fakeFs(
        { [bundledRoot]: ['bitrouter'] },
        {
          [path.join(bundledBitrouter, 'SKILL.md')]: skillMd('bitrouter'),
          [twitter]: 'exists',
          [path.join('/cfg', 'settings.json')]: JSON.stringify({
            bitrouter: { skills: ['twitter', '/abs/team'] },
          }),
        },
      ),
    });
    expect(skillPaths(args)).toEqual([bundledBitrouter, twitter, '/abs/team']);
  });

  it('an unresolved bare name passes through so pi surfaces the warning', () => {
    const args = buildLaunchArgs({ ...base, forwardArgs: ['--skill', 'nope'] });
    expect(skillPaths(args)).toEqual([bundledBitrouter, 'nope']);
  });

  it('malformed or missing settings.json yields no persistent skills', () => {
    expect(readPersistentSkills('/cfg', () => undefined)).toEqual([]);
    expect(readPersistentSkills('/cfg', () => 'not json')).toEqual([]);
    expect(
      readPersistentSkills('/cfg', () => JSON.stringify({ theme: 'light' })),
    ).toEqual([]);
    expect(
      readPersistentSkills('/cfg', () =>
        JSON.stringify({ bitrouter: { skills: ['a', '', 2, 'b'] } }),
      ),
    ).toEqual(['a', 'b']);
  });
});
