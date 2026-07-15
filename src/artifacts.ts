import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * Merge a patch into `<outDir>/.bitrouter/analysis.json` — the machine-readable
 * source of truth that both the audit report renders from and (future) watch
 * mode diffs telemetry against. Creating this file is the only write allowed
 * besides the two report artifacts.
 */
export async function mergeAnalysis(
  outDir: string,
  patch: Record<string, unknown>,
): Promise<string> {
  const dir = path.join(outDir, '.bitrouter');
  const file = path.join(dir, 'analysis.json');
  await mkdir(dir, { recursive: true });
  let existing: Record<string, unknown> = { schemaVersion: 1 };
  try {
    existing = JSON.parse(await readFile(file, 'utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    // no existing analysis.json yet — start fresh
  }
  const merged = { ...existing, ...patch };
  await writeFile(file, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return file;
}
