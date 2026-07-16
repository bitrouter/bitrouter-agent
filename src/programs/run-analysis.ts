import { detectStack, type DetectionResult } from '../detection/index';
import { staticScan, type ScanResult } from '../analysis/scan';
import {
  buildYaml,
  renderAudit,
  buildAnalysisPatch,
  estimateFromScan,
} from '../analysis/render';
import {
  writeYamlArtifact,
  writeAuditArtifact,
  mergeAnalysis,
} from '../artifacts';
import { pickAgentModel } from '../agent/provider';
import { resolveTarget } from '../agent/target';
import { createAnalysisSession } from '../agent/session';
import { createEmitYamlTool } from '../agent/tools/emit-yaml';
import {
  createEmitEstimateTool,
  createPriceLookupTool,
} from '../agent/tools/pricing';
import { createEmitAuditTool } from '../agent/tools/emit-audit';
import {
  buildAuditPrompt,
  buildEstimatePrompt,
  buildYamlPrompt,
} from '../agent/prompts';
import type { RunConfig } from '../config';
import type { WizardUI } from '../ui';

/** Which artifacts a command wants. Estimate always feeds analysis.json. */
export interface Produce {
  yaml: boolean;
  audit: boolean;
}
export const PRODUCE_ALL: Produce = { yaml: true, audit: true };

export interface AnalysisResult {
  artifacts: string[];
  mode: 'offline' | 'llm';
}

function disclosureText(cfg: RunConfig): string {
  if (cfg.offline) {
    return 'Data handling: running fully offline — your code is scanned locally and nothing leaves your machine.';
  }
  // Disclose the ACTUAL destination: BITROUTER_TARGET/BITROUTER_BASE_URL can
  // override --target, so resolve it rather than echo the flag.
  const t = resolveTarget(cfg.target);
  return `Data handling: to analyze your code, snippets are sent to a model via BitRouter (${t.mode} → ${t.baseUrl}). No artifacts are uploaded.`;
}

export async function runAnalysis(
  cfg: RunConfig,
  ui: WizardUI,
  produce: Produce = PRODUCE_ALL,
): Promise<AnalysisResult> {
  const detection = await detectStack(cfg.installDir);
  const scan = await staticScan(cfg.installDir);
  ui.disclose(disclosureText(cfg));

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

  const wantCount = 1 + (produce.audit ? 1 : 0) + (produce.yaml ? 1 : 0);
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

  if (produce.yaml) {
    const res = await writeYamlArtifact(cfg.outDir, buildYaml(scan));
    if (!res.ok) {
      throw new Error(
        `generated bitrouter.yaml failed validation: ${res.errors.join('; ')}`,
      );
    }
    if (res.redirected) {
      ui.warn(
        `Existing bitrouter.yaml left untouched — wrote the generated policy to ${res.file}. Review and merge.`,
      );
    }
    artifacts.push(res.file);
  }
  if (produce.audit) {
    artifacts.push(
      await writeAuditArtifact(
        cfg.outDir,
        renderAudit(scan, estimate, detection),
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
      createEmitYamlTool(cfg.outDir, onEmit),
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
  if (produce.yaml) {
    ui.step('Generating policy…');
    await session.prompt(buildYamlPrompt(detection, scan));
  }
  return [...seen];
}
