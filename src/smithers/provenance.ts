import { createHash } from 'node:crypto';
import { chmod, lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findSecretLiterals } from '../secrets';
import { runProcess } from './process';

export interface ProvenanceInput {
  label: string;
  path: string;
}

export interface ProvenanceCommand {
  label: string;
  executable: string;
  args: string[];
}

export interface ExperimentManifest {
  schemaVersion: 1;
  generatedAt: string;
  environment: {
    node: string;
    platform: NodeJS.Platform;
    architecture: string;
    release: string;
  };
  config: Record<string, unknown>;
  inputs: Record<
    string,
    { path: string; type: 'file' | 'directory'; sha256: string; files: number }
  >;
  commands: Record<
    string,
    { executable: string; args: string[]; version: string }
  >;
  gitRepositories: Record<
    string,
    { path: string; commit: string; dirty: boolean }
  >;
  dockerImages: Record<string, { repoDigests: string[] }>;
}

interface TreeFile {
  absolute: string;
  relative: string;
}

const JSON_SECRET_FIELD =
  /"(?:api[_-]?key|authorization|auth[_-]?token|access[_-]?token|secret[_-]?key|secret|password|passwd|bearer[_-]?token)"\s*:\s*"(?!\$\{)[^"]+"/i;

async function listTree(root: string): Promise<TreeFile[]> {
  const rootStat = await lstat(root);
  if (rootStat.isSymbolicLink()) {
    throw new Error(`unsupported artifact entry: ${root}`);
  }
  if (rootStat.isFile()) {
    return [{ absolute: root, relative: path.basename(root) }];
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`unsupported artifact entry: ${root}`);
  }
  const files: TreeFile[] = [];
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
      } else if (entry.isFile()) {
        files.push({ absolute, relative: path.relative(root, absolute) });
      } else {
        throw new Error(`unsupported artifact entry: ${absolute}`);
      }
    }
  };
  await visit(root);
  return files;
}

async function sha256File(file: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
}

async function hashInput(inputPath: string): Promise<{
  path: string;
  type: 'file' | 'directory';
  sha256: string;
  files: number;
}> {
  const resolved = path.resolve(inputPath);
  const stats = await lstat(resolved);
  if (stats.isSymbolicLink()) {
    throw new Error(`unsupported provenance input: ${resolved}`);
  }
  if (stats.isFile()) {
    return {
      path: resolved,
      type: 'file',
      sha256: await sha256File(resolved),
      files: 1,
    };
  }
  if (!stats.isDirectory()) {
    throw new Error(`unsupported provenance input: ${resolved}`);
  }
  const files = await listTree(resolved);
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file.relative);
    hash.update('\0');
    hash.update(await sha256File(file.absolute));
    hash.update('\n');
  }
  return {
    path: resolved,
    type: 'directory',
    sha256: hash.digest('hex'),
    files: files.length,
  };
}

async function checkedOutput(
  label: string,
  executable: string,
  args: string[],
): Promise<string> {
  const result = await runProcess(executable, args, { timeoutMs: 30_000 });
  if (result.timedOut || result.exitCode !== 0) {
    throw new Error(
      `${label} failed${result.timedOut ? ' by timeout' : ` with exit ${String(result.exitCode)}`}`,
    );
  }
  const output = result.stdout.trim() || result.stderr.trim();
  if (!output) throw new Error(`${label} produced no output`);
  return output;
}

function secretRules(text: string): string[] {
  const rules = findSecretLiterals(text).map(() => 'provider-key-literal');
  if (JSON_SECRET_FIELD.test(text)) rules.push('json-secret-field');
  return [...new Set(rules)];
}

export async function scanArtifactTreeForSecrets(
  root: string,
  options: { excludeBenchmarkWorktrees?: boolean } = {},
): Promise<{ filesScanned: number }> {
  const files = await listTree(path.resolve(root));
  let filesScanned = 0;
  for (const file of files) {
    const segments = file.relative.split(/[\\/]/);
    const isBenchmarkWorktree = segments.some(
      (segment, index) =>
        (segment === 'public' || segment === 'private') &&
        index > 0 &&
        ['baseline', 'training', 'holdout'].includes(segments[index - 1]!),
    );
    if (options.excludeBenchmarkWorktrees && isBenchmarkWorktree) continue;
    const contents = await readFile(file.absolute);
    if (contents.includes(0)) continue;
    filesScanned += 1;
    const rules = secretRules(contents.toString('utf8'));
    if (rules.length) {
      throw new Error(
        `secret scan failed for ${file.relative}: ${rules.join(', ')}`,
      );
    }
  }
  return { filesScanned };
}

export async function writeExperimentManifest(options: {
  output: string;
  inputs: ProvenanceInput[];
  commands: ProvenanceCommand[];
  gitRepositories: ProvenanceInput[];
  dockerImages: string[];
  dockerBin?: string;
  config: Record<string, unknown>;
}): Promise<ExperimentManifest> {
  const inputs: ExperimentManifest['inputs'] = {};
  for (const input of options.inputs) {
    if (inputs[input.label])
      throw new Error(`duplicate input label: ${input.label}`);
    inputs[input.label] = await hashInput(input.path);
  }

  const commands: ExperimentManifest['commands'] = {};
  for (const command of options.commands) {
    if (commands[command.label]) {
      throw new Error(`duplicate command label: ${command.label}`);
    }
    commands[command.label] = {
      executable: path.resolve(command.executable),
      args: [...command.args],
      version: await checkedOutput(
        `version command ${command.label}`,
        command.executable,
        command.args,
      ),
    };
  }

  const gitRepositories: ExperimentManifest['gitRepositories'] = {};
  for (const repository of options.gitRepositories) {
    const repositoryPath = path.resolve(repository.path);
    const commit = await checkedOutput(
      `git commit ${repository.label}`,
      'git',
      ['-C', repositoryPath, 'rev-parse', 'HEAD'],
    );
    if (!/^[0-9a-f]{40}$/.test(commit)) {
      throw new Error(`git commit ${repository.label} is not a SHA-1`);
    }
    const status = await runProcess(
      'git',
      ['-C', repositoryPath, 'status', '--porcelain'],
      { timeoutMs: 30_000 },
    );
    if (status.timedOut || status.exitCode !== 0) {
      throw new Error(`git status ${repository.label} failed`);
    }
    gitRepositories[repository.label] = {
      path: repositoryPath,
      commit,
      dirty: Boolean(status.stdout.trim()),
    };
  }

  const dockerImages: ExperimentManifest['dockerImages'] = {};
  for (const image of options.dockerImages) {
    const raw = await checkedOutput(
      `Docker image inspect ${image}`,
      options.dockerBin ?? 'docker',
      ['image', 'inspect', '--format', '{{json .RepoDigests}}', image],
    );
    const decoded = JSON.parse(raw) as unknown;
    if (
      !Array.isArray(decoded) ||
      !decoded.every((value) => typeof value === 'string')
    ) {
      throw new Error(
        `Docker image ${image} repo digests must be a string array`,
      );
    }
    dockerImages[image] = { repoDigests: [...decoded].sort() };
  }

  const manifest: ExperimentManifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      release: os.release(),
    },
    config: options.config,
    inputs,
    commands,
    gitRepositories,
    dockerImages,
  };
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  const rules = secretRules(serialized);
  if (rules.length) {
    throw new Error(
      `experiment manifest contains secrets: ${rules.join(', ')}`,
    );
  }
  await writeFile(options.output, serialized, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(options.output, 0o600);
  return manifest;
}
