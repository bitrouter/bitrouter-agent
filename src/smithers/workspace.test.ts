import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { prepareCaseRoot, prepareSmithersWorkspace } from './workspace';

describe('prepareSmithersWorkspace', () => {
  it('isolates config, database, socket and policy without changing sources', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-workspace-'));
    const sourceConfig = path.join(root, 'bitrouter.yaml');
    const sourcePolicy = path.join(root, 'locks', 'policy.yaml');
    await writeFile(
      sourceConfig,
      [
        'server:',
        '  listen: 0.0.0.0:4356',
        'database:',
        '  url: sqlite://user.db',
        'policy:',
        '  path: locks/policy.yaml',
        '  writeback: evolve',
        'providers: {}',
        '',
      ].join('\n'),
    );
    await mkdir(path.dirname(sourcePolicy), { recursive: true });
    await writeFile(
      sourcePolicy,
      [
        'lockfileVersion: 1',
        'policies:',
        '  smithers:',
        '    routes: {}',
        '    adequacy:',
        '      enabled: true',
        '      explore_enabled: true',
        '',
      ].join('\n'),
    );
    const originalConfig = await readFile(sourceConfig, 'utf8');
    const originalPolicy = await readFile(sourcePolicy, 'utf8');
    const directory = path.join(root, 'run', 'baseline');

    const workspace = await prepareSmithersWorkspace({
      sourceConfig,
      directory,
      port: 4567,
      exploreEnabled: false,
    });

    expect(await readFile(sourceConfig, 'utf8')).toBe(originalConfig);
    expect(await readFile(sourcePolicy, 'utf8')).toBe(originalPolicy);
    expect(workspace).toEqual({
      directory,
      configPath: path.join(directory, 'bitrouter.yaml'),
      policyPath: path.join(directory, 'policy-lock.yaml'),
      databasePath: path.join(directory, 'bitrouter.db'),
      baseUrl: 'http://127.0.0.1:4567/v1',
      publicRoot: path.join(directory, 'public'),
      privateRoot: path.join(directory, 'private'),
      shardsRoot: path.join(directory, 'private', 'case-shards'),
    });
    const config = parse(await readFile(workspace.configPath, 'utf8'));
    expect(config.server.listen).toBe('127.0.0.1:4567');
    expect(Buffer.byteLength(config.server.control_socket)).toBeLessThan(96);
    expect(config.database.url).toBe(
      `sqlite://${path.join(directory, 'bitrouter.db')}`,
    );
    expect(config.policy).toEqual({
      path: path.join(directory, 'policy-lock.yaml'),
      writeback: 'locked',
    });
    expect(
      parse(await readFile(workspace.policyPath, 'utf8')).policies.smithers
        .adequacy.explore_enabled,
    ).toBe(false);
  });

  it('copies hidden data only under private and creates one public root per case', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-workspace-'));
    const sourceConfig = path.join(root, 'bitrouter.yaml');
    const privateSource = path.join(root, 'private-source');
    await writeFile(sourceConfig, 'server: {}\npolicy: {}\n');
    await writeFile(
      path.join(root, 'policy-lock.yaml'),
      'lockfileVersion: 1\npolicies: {}\n',
    );
    await mkdir(path.join(privateSource, 'instances'), { recursive: true });
    await writeFile(
      path.join(privateSource, 'instances', 'secret.json'),
      '{"test_patch":"hidden"}\n',
    );

    const workspace = await prepareSmithersWorkspace({
      sourceConfig,
      directory: path.join(root, 'phase'),
      port: 4571,
      privateDataSource: privateSource,
    });
    const caseRoot = await prepareCaseRoot(
      workspace,
      'iterative__dvc_1/2',
    );

    await expect(
      readFile(
        path.join(workspace.privateRoot, 'instances', 'secret.json'),
        'utf8',
      ),
    ).resolves.toContain('hidden');
    await expect(
      access(path.join(workspace.publicRoot, 'instances')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    expect(caseRoot).toBe(
      path.join(workspace.publicRoot, 'iterative__dvc_1_2'),
    );
    if (process.platform !== 'win32') {
      expect((await stat(workspace.publicRoot)).mode & 0o777).toBe(0o700);
      expect((await stat(workspace.privateRoot)).mode & 0o777).toBe(0o700);
      expect(
        (
          await stat(
            path.join(workspace.privateRoot, 'instances', 'secret.json'),
          )
        ).mode & 0o777,
      ).toBe(0o600);
    }
  });

  it('uses the default sibling policy and can install an explicit candidate', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-workspace-'));
    const sourceConfig = path.join(root, 'bitrouter.yaml');
    const defaultPolicy = path.join(root, 'policy-lock.yaml');
    const candidatePolicy = path.join(root, 'candidate.yaml');
    await writeFile(sourceConfig, 'server: {}\npolicy: {}\n');
    await writeFile(defaultPolicy, 'lockfileVersion: 1\npolicies: {}\n');
    await writeFile(
      candidatePolicy,
      'lockfileVersion: 1\npolicies:\n  smithers:\n    routes:\n      chosen: economy\n',
    );

    const workspace = await prepareSmithersWorkspace({
      sourceConfig,
      policySource: candidatePolicy,
      directory: path.join(root, 'holdout'),
      port: 4568,
    });

    expect(await readFile(workspace.policyPath, 'utf8')).toBe(
      await readFile(candidatePolicy, 'utf8'),
    );
  });

  it('uses a collision-resistant short control socket for deep run paths', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-workspace-'));
    const sourceConfig = path.join(root, 'bitrouter.yaml');
    await writeFile(sourceConfig, 'server: {}\npolicy: {}\n');
    await writeFile(
      path.join(root, 'policy-lock.yaml'),
      'lockfileVersion: 1\npolicies: {}\n',
    );
    const workspace = await prepareSmithersWorkspace({
      sourceConfig,
      directory: path.join(root, 'a'.repeat(80), 'baseline'),
      port: 4569,
    });
    const config = parse(await readFile(workspace.configPath, 'utf8'));
    expect(config.server.control_socket).toMatch(
      /br-smithers-[a-f0-9]{16}\.sock$/,
    );
    expect(Buffer.byteLength(config.server.control_socket)).toBeLessThan(96);
  });

  it.skipIf(process.platform === 'win32')(
    'protects copied provider credentials and policy artifacts from other users',
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'smithers-workspace-'));
      const sourceConfig = path.join(root, 'bitrouter.yaml');
      await writeFile(
        sourceConfig,
        'server: {}\npolicy: {}\nproviders:\n  openai:\n    api_key: secret\n',
      );
      await writeFile(
        path.join(root, 'policy-lock.yaml'),
        'lockfileVersion: 1\npolicies: {}\n',
      );

      const workspace = await prepareSmithersWorkspace({
        sourceConfig,
        directory: path.join(root, 'run', 'baseline'),
        port: 4570,
      });

      expect((await stat(workspace.directory)).mode & 0o777).toBe(0o700);
      expect((await stat(workspace.configPath)).mode & 0o777).toBe(0o600);
      expect((await stat(workspace.policyPath)).mode & 0o777).toBe(0o600);
    },
  );
});
