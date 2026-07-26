import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { excludeSmithersRuntimeFromGit } from './operational-files';

describe('SWE-EVO operational files', () => {
  it('idempotently excludes Smithers runtime artifacts from the candidate patch', async () => {
    const repo = await mkdtemp(path.join(tmpdir(), 'sweevo-git-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    await writeFile(path.join(repo, 'source.py'), 'before\n');
    execFileSync('git', ['add', 'source.py'], { cwd: repo });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=BitRouter Test',
        '-c',
        'user.email=test@bitrouter.local',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-qm',
        'fixture',
      ],
      { cwd: repo },
    );
    await mkdir(path.join(repo, '.smithers', 'executions'), {
      recursive: true,
    });
    await writeFile(path.join(repo, '.smithers', 'trace.ndjson'), '{}\n');
    await writeFile(path.join(repo, 'source.py'), 'after\n');

    excludeSmithersRuntimeFromGit(repo);
    excludeSmithersRuntimeFromGit(repo);

    const exclude = await readFile(
      path.join(repo, '.git', 'info', 'exclude'),
      'utf8',
    );
    expect(exclude.match(/^\.smithers\/$/gm)).toHaveLength(1);
    expect(
      execFileSync('git', ['status', '--short'], {
        cwd: repo,
        encoding: 'utf8',
      }),
    ).toBe(' M source.py\n');
  });
});
