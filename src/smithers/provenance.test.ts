import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  scanArtifactTreeForSecrets,
  writeExperimentManifest,
} from './provenance';

describe('Smithers experiment provenance', () => {
  it('hashes exact inputs and records commands, git commits, and Docker digests', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-provenance-'));
    const workflow = path.join(root, 'workflow.tsx');
    const tree = path.join(root, 'private-inputs');
    const output = path.join(root, 'manifest.json');
    const fakeBin = path.join(root, 'fake-command');
    const fakeDocker = path.join(root, 'fake-docker');
    await writeFile(workflow, 'export const workflow = true;\n');
    await mkdir(tree);
    await writeFile(path.join(tree, 'b.txt'), 'b\n');
    await writeFile(path.join(tree, 'a.txt'), 'a\n');
    await writeFile(
      fakeBin,
      '#!/usr/bin/env node\nprocess.stdout.write("tool 1.2.3\\n");\n',
      { mode: 0o700 },
    );
    await writeFile(
      fakeDocker,
      [
        '#!/usr/bin/env node',
        'process.stdout.write(\'["repo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]\\n\');',
      ].join('\n'),
      { mode: 0o700 },
    );

    const manifest = await writeExperimentManifest({
      output,
      inputs: [
        { label: 'workflow', path: workflow },
        { label: 'private', path: tree },
      ],
      commands: [{ label: 'tool', executable: fakeBin, args: ['--version'] }],
      gitRepositories: [
        {
          label: 'agent',
          path: process.cwd(),
        },
      ],
      dockerImages: ['repo:fixture'],
      dockerBin: fakeDocker,
      config: {
        suiteId: 'fixture',
        routes: ['openai-codex:gpt-5.6-sol'],
      },
    });

    expect(manifest.inputs.workflow?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.inputs.private).toMatchObject({
      type: 'directory',
      files: 2,
    });
    expect(manifest.commands.tool?.version).toBe('tool 1.2.3');
    expect(manifest.commands.tool?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.gitRepositories.agent?.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.dockerImages['repo:fixture']?.repoDigests).toEqual([
      'repo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    ]);
    expect((await stat(output)).mode & 0o777).toBe(0o600);
    await expect(readFile(output, 'utf8')).resolves.not.toContain(
      'access_token',
    );
  });

  it('records the exact Git source for an executable built inside a repository', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-tool-source-'));
    const output = path.join(root, 'manifest.json');
    const fakeBin = path.join(root, 'tool');
    await writeFile(
      fakeBin,
      '#!/usr/bin/env node\nprocess.stdout.write("tool 1.0.0\\n");\n',
      { mode: 0o700 },
    );
    const { runProcess } = await import('./process');
    for (const args of [
      ['init'],
      ['add', 'tool'],
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-m',
        'fixture',
      ],
    ]) {
      const result = await runProcess('git', ['-C', root, ...args]);
      expect(result.exitCode).toBe(0);
    }

    const manifest = await writeExperimentManifest({
      output,
      inputs: [],
      commands: [{ label: 'tool', executable: fakeBin, args: ['--version'] }],
      gitRepositories: [],
      dockerImages: [],
      config: {},
    });

    expect(manifest.commands.tool?.sourceGit).toMatchObject({
      path: await import('node:fs/promises').then(({ realpath }) =>
        realpath(root),
      ),
      dirty: false,
    });
    expect(manifest.commands.tool?.sourceGit?.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('fails closed on secrets without echoing their values', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-secrets-'));
    const secret = 'sk-ABCDEFGHIJKLMNOPQRSTUV';
    await writeFile(
      path.join(root, 'trace.jsonl'),
      `${JSON.stringify({ access_token: secret })}\n`,
    );

    let error: Error | undefined;
    try {
      await scanArtifactTreeForSecrets(root);
    } catch (caught) {
      error = caught as Error;
    }
    expect(error?.message).toContain('trace.jsonl');
    expect(error?.message).toContain('json-secret-field');
    expect(error?.message).not.toContain(secret);

    await writeFile(path.join(root, 'trace.jsonl'), '{"token_count":42}\n');
    await expect(scanArtifactTreeForSecrets(root)).resolves.toEqual({
      filesScanned: 1,
    });
  });

  it('excludes benchmark worktrees but still scans generated artifacts', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-artifacts-'));
    const publicTree = path.join(root, 'baseline', 'public', 'fixture-repo');
    await mkdir(publicTree, { recursive: true });
    await writeFile(
      path.join(publicTree, 'source.py'),
      'payload = {"secret": "ordinary-domain-field"}\n',
    );
    await writeFile(path.join(root, 'optimization-report.json'), '{}\n');

    await expect(scanArtifactTreeForSecrets(root)).rejects.toThrow(
      'json-secret-field',
    );
    await expect(
      scanArtifactTreeForSecrets(root, { excludeBenchmarkWorktrees: true }),
    ).resolves.toEqual({ filesScanned: 1 });

    const trace = path.join(root, 'baseline', 'baseline-traces.jsonl');
    await writeFile(trace, '{"access_token":"not-a-real-token"}\n');
    await expect(
      scanArtifactTreeForSecrets(root, { excludeBenchmarkWorktrees: true }),
    ).rejects.toThrow('baseline-traces.jsonl');
  });

  it('rejects symlinks instead of hashing content outside the admitted tree', async () => {
    if (process.platform === 'win32') return;
    const root = await mkdtemp(path.join(tmpdir(), 'smithers-provenance-'));
    const outside = path.join(root, 'outside');
    const tree = path.join(root, 'tree');
    await writeFile(outside, 'outside\n');
    await mkdir(tree);
    await import('node:fs/promises').then(({ symlink }) =>
      symlink(outside, path.join(tree, 'link')),
    );
    await chmod(tree, 0o700);
    await expect(scanArtifactTreeForSecrets(tree)).rejects.toThrow(
      'unsupported artifact entry',
    );
  });
});
