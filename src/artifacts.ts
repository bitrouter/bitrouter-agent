import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { validateBitrouterYaml } from './yaml/validate';

/**
 * Merge a patch into `<outDir>/.bitrouter/analysis.json` — the machine-readable
 * source of truth that both the audit report renders from and (future) watch
 * mode diffs telemetry against.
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

export interface YamlWriteResult {
  ok: boolean;
  file: string;
  errors: string[];
  validator?: string;
  /**
   * True when an existing (user-owned) `bitrouter.yaml` was preserved and the
   * content was written to `bitrouter.proposed.yaml` instead.
   */
  redirected?: boolean;
}

/**
 * Validate then write `<outDir>/bitrouter.yaml`. Never writes an invalid file,
 * and — to honor zero-write — never overwrites an existing `bitrouter.yaml`
 * whose content differs: that content is written to `bitrouter.proposed.yaml`
 * for the user to review and merge.
 */
export async function writeYamlArtifact(
  outDir: string,
  yamlText: string,
): Promise<YamlWriteResult> {
  const result = await validateBitrouterYaml(yamlText);
  const target = path.join(outDir, 'bitrouter.yaml');
  if (!result.ok) {
    return {
      ok: false,
      file: target,
      errors: result.errors,
      validator: result.validator,
    };
  }
  await mkdir(outDir, { recursive: true });

  let file = target;
  let redirected = false;
  if (existsSync(target)) {
    const current = await readFile(target, 'utf8').catch(() => null);
    if (current !== null && current !== yamlText) {
      file = path.join(outDir, 'bitrouter.proposed.yaml');
      redirected = true;
    }
  }
  await writeFile(file, yamlText, 'utf8');
  return {
    ok: true,
    file,
    errors: [],
    validator: result.validator,
    redirected,
  };
}

/** Write `<outDir>/bitrouter-audit.md`. */
export async function writeAuditArtifact(
  outDir: string,
  markdown: string,
): Promise<string> {
  const file = path.join(outDir, 'bitrouter-audit.md');
  await mkdir(outDir, { recursive: true });
  await writeFile(file, markdown, 'utf8');
  return file;
}

/**
 * Validate then write `<outDir>/bitrouter.optimized.yaml` — the observed (T1)
 * policy PROPOSAL. A separate file from `bitrouter.yaml` so the user's own
 * config is never overwritten (zero-write).
 */
export async function writeOptimizedYamlArtifact(
  outDir: string,
  yamlText: string,
): Promise<YamlWriteResult> {
  const result = await validateBitrouterYaml(yamlText);
  const file = path.join(outDir, 'bitrouter.optimized.yaml');
  if (!result.ok) {
    return {
      ok: false,
      file,
      errors: result.errors,
      validator: result.validator,
    };
  }
  await mkdir(outDir, { recursive: true });
  await writeFile(file, yamlText, 'utf8');
  return { ok: true, file, errors: [], validator: result.validator };
}

/** Write `<outDir>/bitrouter-optimizer.md` (the observed report). */
export async function writeOptimizerReport(
  outDir: string,
  markdown: string,
): Promise<string> {
  const file = path.join(outDir, 'bitrouter-optimizer.md');
  await mkdir(outDir, { recursive: true });
  await writeFile(file, markdown, 'utf8');
  return file;
}
