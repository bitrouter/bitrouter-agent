import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { detectStack, type DetectionResult } from '../detection/index';
import { staticScan, type ScanResult } from '../analysis/scan';
import type { AuditCompat } from '../analysis/render';
import { routingSection, auditHeader } from '../analysis/render';
import {
  renderAudit,
  buildAnalysisPatch,
  estimateFromScan,
} from '../analysis/render';
import { writeAuditArtifact, mergeAnalysis } from '../artifacts';
import { diagnoseUserConfig, type Diagnostic } from '../yaml/validate';
import { pickAgentModel } from '../agent/provider';
import { resolveTarget } from '../agent/target';
import { createAnalysisSession } from '../agent/session';
import {
  createEmitEstimateTool,
  createPriceLookupTool,
} from '../agent/tools/pricing';
import { createEmitAuditTool } from '../agent/tools/emit-audit';
import { buildAuditPrompt, buildEstimatePrompt } from '../agent/prompts';
import { checkCompat, generatedBy } from '../compat';
import type { RunConfig } from '../config';
import type { WizardUI } from '../ui';

/**
 * Which artifacts a command wants. Estimate always feeds analysis.json.
 *
 * There is no `yaml` member and no code path behind one: the wizard emits an
 * audit and `.bitrouter/analysis.json`, never routing config.
 */
export interface Produce {
  audit: boolean;
}
export const PRODUCE_ALL: Produce = { audit: true };

export interface AnalysisResult {
  artifacts: string[];
  mode: 'offline' | 'llm';
}

async function disclosureText(cfg: RunConfig): Promise<string> {
  if (cfg.offline) {
    return 'Data handling: running fully offline — your code is scanned locally and nothing leaves your machine.';
  }
  // Disclose the ACTUAL destination: the endpoint is resolved (env → `bitrouter
  // status` → loopback default), never hardcoded.
  const t = await resolveTarget({ cwd: cfg.installDir });
  return `Data handling: to analyze your code, snippets are sent to a model via BitRouter (${t.baseUrl}, resolved from ${t.source}). No artifacts are uploaded.`;
}

/** Provenance header for the audit — warns on a mismatch, never fails. */
export async function auditCompat(): Promise<AuditCompat> {
  const report = await checkCompat(import.meta.url);
  return { ...report, generatedBy: generatedBy(import.meta.url) };
}

export async function runAnalysis(
  cfg: RunConfig,
  ui: WizardUI,
  produce: Produce = PRODUCE_ALL,
): Promise<AnalysisResult> {
  const detection = await detectStack(cfg.installDir);
  const scan = await staticScan(cfg.installDir);
  ui.disclose(await disclosureText(cfg));

  if (cfg.offline) {
    ui.step('Analyzing offline (static scan)…');
    return {
      artifacts: await runOffline(cfg, detection, scan, produce, ui),
      mode: 'offline',
    };
  }

  const consented = await ui.confirm(
    'Send code snippets to the model via BitRouter to analyze? [y/N] ',
  );
  if (!consented) {
    ui.warn('Consent declined — using offline analysis instead.');
    return {
      artifacts: await runOffline(cfg, detection, scan, produce, ui),
      mode: 'offline',
    };
  }

  const wantCount = 1 + (produce.audit ? 1 : 0);
  try {
    const artifacts = await runLlm(cfg, detection, scan, produce, ui);
    if (new Set(artifacts).size >= wantCount) {
      return { artifacts: [...new Set(artifacts)], mode: 'llm' };
    }
    ui.warn('LLM run produced incomplete artifacts — completing offline.');
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    ui.warn(`LLM path unavailable (${msg}) — using offline analysis.`);
  }
  return {
    artifacts: await runOffline(cfg, detection, scan, produce, ui),
    mode: 'offline',
  };
}

async function runOffline(
  cfg: RunConfig,
  detection: DetectionResult,
  scan: ScanResult,
  produce: Produce,
  ui: WizardUI,
): Promise<string[]> {
  const estimate = estimateFromScan(scan);
  const artifacts: string[] = [];

  if (produce.audit) {
    const compat = await auditCompat();
    if (compat.warning) ui.warn(compat.warning);
    const diagnostic = await runDiagnostic(cfg, ui);
    artifacts.push(
      await writeAuditArtifact(
        cfg.outDir,
        renderAudit(scan, estimate, detection, compat, diagnostic),
      ),
    );
  }
  artifacts.push(
    await mergeAnalysis(
      cfg.outDir,
      buildAnalysisPatch(scan, estimate, detection),
    ),
  );
  return artifacts;
}

/**
 * Inspect the USER's existing BitRouter config with the real parser and report
 * what is wrong with it. Never fatal — an absent binary or absent config is a
 * note in the audit, not a failure.
 */
async function runDiagnostic(
  cfg: RunConfig,
  ui: WizardUI,
): Promise<Diagnostic> {
  const diagnostic = await diagnoseUserConfig(cfg.installDir);
  for (const e of diagnostic.errors) ui.warn(`Your BitRouter config: ${e}`);
  return diagnostic;
}

/**
 * The model authors the prose; the HOST owns every recommendation. Appending
 * these sections after the emit is what keeps the online path from drifting
 * from the offline one — the provenance header, the resolved command block,
 * the provider prerequisite and the `tool_safe_tiers` warning are facts we
 * verified, not things to re-derive per run.
 */
async function completeLlmAudit(
  cfg: RunConfig,
  scan: ScanResult,
  ui: WizardUI,
): Promise<string | null> {
  const file = path.join(cfg.outDir, 'bitrouter-audit.md');
  const body = await readFile(file, 'utf8').catch(() => null);
  if (body === null) return null;
  const compat = await auditCompat();
  if (compat.warning) ui.warn(compat.warning);
  const diagnostic = await runDiagnostic(cfg, ui);
  const rebuilt = [
    ...auditHeader(compat, diagnostic),
    body.trimEnd(),
    '',
    ...routingSection(scan),
  ].join('\n');
  return writeAuditArtifact(cfg.outDir, rebuilt);
}

async function runLlm(
  cfg: RunConfig,
  detection: DetectionResult,
  scan: ScanResult,
  produce: Produce,
  ui: WizardUI,
): Promise<string[]> {
  const { target, rawModels, modelRef } = await pickAgentModel(cfg);
  const seen = new Set<string>();
  const onEmit = (f: string): void => {
    seen.add(f);
  };

  const session = await createAnalysisSession({
    installDir: cfg.installDir,
    target,
    rawModels,
    modelRef,
    customTools: [
      createPriceLookupTool(),
      createEmitAuditTool(cfg.outDir, onEmit),
      createEmitEstimateTool(cfg.outDir, onEmit),
    ],
  });
  session.subscribe((event) => {
    if (cfg.debug) process.stderr.write(`[pi] ${event.type}\n`);
  });

  if (produce.audit) {
    ui.step('Auditing…');
    await session.prompt(buildAuditPrompt(detection, scan));
  }
  ui.step('Estimating…');
  await session.prompt(buildEstimatePrompt(detection, scan));
  if (produce.audit) {
    const completed = await completeLlmAudit(cfg, scan, ui);
    if (completed) seen.add(completed);
  }
  return [...seen];
}
