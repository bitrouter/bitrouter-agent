import { execFile } from 'node:child_process';
import { chmod, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

function dataArgument(argv: string[]): string {
  const index = argv.indexOf('--data');
  const value = index >= 0 ? argv[index + 1] : undefined;
  if (!value || argv.length !== 2) {
    throw new Error('usage: verify-gold.ts --data <private-directory>');
  }
  return path.resolve(value);
}

async function repoDigests(image: string): Promise<string[]> {
  const { stdout } = await execFileAsync(
    'docker',
    ['image', 'inspect', '--format', '{{json .RepoDigests}}', image],
    { timeout: 30_000, maxBuffer: 1024 * 1024 },
  );
  const decoded = JSON.parse(stdout.trim()) as unknown;
  if (
    !Array.isArray(decoded) ||
    !decoded.every((value) => typeof value === 'string')
  ) {
    throw new Error(`Docker image ${image} has invalid RepoDigests`);
  }
  return [...decoded].sort();
}

async function writePrivate(file: string, contents: string): Promise<void> {
  await writeFile(file, contents, { encoding: 'utf8', mode: 0o600 });
  await chmod(file, 0o600);
}

async function main(): Promise<void> {
  const privateRoot = dataArgument(process.argv.slice(2));
  process.env.BITROUTER_SWEEVO_PRIVATE_DIR = privateRoot;
  const { loadPrivateInstance, scoreCandidate } = await import('./harness');
  const instanceFiles = (await readdir(path.join(privateRoot, 'instances')))
    .filter((file) => file.endsWith('.json'))
    .sort();
  if (instanceFiles.length !== 7) {
    throw new Error(
      `gold verification requires 7 instances; got ${instanceFiles.length}`,
    );
  }

  const rows: Array<{
    instanceId: string;
    image: string;
    resolved: number;
    fixRate: number;
    f2pPassed: number;
    f2pTotal: number;
    p2pPassed: number;
    p2pTotal: number;
    allP2pPass: boolean;
    candidateApplied: boolean;
    testpatchApplied: boolean;
    timedOut: boolean;
    durationSeconds: number;
  }> = [];
  const images = new Set<string>();
  for (const file of instanceFiles) {
    const id = file.slice(0, -'.json'.length);
    const instance = loadPrivateInstance(id);
    const gold = await readFile(
      path.join(privateRoot, 'gold', `${id}.patch`),
      'utf8',
    );
    process.stderr.write(`[gold] ${id} ... `);
    const score = scoreCandidate(id, gold);
    const passed =
      score.resolved === 1 &&
      score.fix_rate === 1 &&
      score.f2p_passed === score.f2p_total &&
      score.p2p_passed === score.p2p_total &&
      score.all_p2p_pass &&
      score.candidate_applied &&
      score.testpatch_applied &&
      !score.timed_out;
    process.stderr.write(
      `${passed ? 'OK' : 'FAIL'} resolved=${score.resolved} F2P=${score.f2p_passed}/${score.f2p_total} P2P=${score.p2p_passed}/${score.p2p_total} (${score.duration_s}s)\n`,
    );
    rows.push({
      instanceId: id,
      image: instance.image,
      resolved: score.resolved,
      fixRate: score.fix_rate,
      f2pPassed: score.f2p_passed,
      f2pTotal: score.f2p_total,
      p2pPassed: score.p2p_passed,
      p2pTotal: score.p2p_total,
      allP2pPass: score.all_p2p_pass,
      candidateApplied: score.candidate_applied,
      testpatchApplied: score.testpatch_applied,
      timedOut: score.timed_out,
      durationSeconds: score.duration_s,
    });
    images.add(instance.image);
  }

  const failed = rows.filter(
    (row) =>
      row.resolved !== 1 ||
      row.fixRate !== 1 ||
      row.f2pPassed !== row.f2pTotal ||
      row.p2pPassed !== row.p2pTotal ||
      !row.allP2pPass ||
      !row.candidateApplied ||
      !row.testpatchApplied ||
      row.timedOut,
  );
  const dockerImages: Record<string, { repoDigests: string[] }> = {};
  for (const image of [...images].sort()) {
    dockerImages[image] = { repoDigests: await repoDigests(image) };
  }
  const outputRoot = path.dirname(privateRoot);
  const verification = {
    schemaVersion: 1,
    reproduced: rows.length - failed.length,
    total: rows.length,
    rows,
    dockerImages,
  };
  await writePrivate(
    path.join(outputRoot, 'gold-verification.json'),
    `${JSON.stringify(verification, null, 2)}\n`,
  );
  const manifestPath = path.join(outputRoot, 'dataset-manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<
    string,
    unknown
  >;
  manifest.dockerImages = dockerImages;
  manifest.goldVerification = {
    reproduced: verification.reproduced,
    total: verification.total,
    path: 'gold-verification.json',
  };
  await writePrivate(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  process.stdout.write(
    `${verification.reproduced}/${verification.total} reproduced\n`,
  );
  if (failed.length) {
    throw new Error(
      `gold fairness gate failed: ${failed.map((row) => row.instanceId).join(', ')}`,
    );
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
