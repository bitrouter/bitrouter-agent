import { detectStack } from '../detection/index';
import { pickAgentModel } from '../agent/provider';
import { createAnalysisSession } from '../agent/session';
import { createEmitYamlTool } from '../agent/tools/emit-yaml';
import { buildYamlPrompt } from '../agent/prompts';
import type { RunConfig } from '../config';

export interface AnalysisResult {
  artifacts: string[];
}

/**
 * The scripted spine. v1/M3 runs the YAML phase only; the audit and estimate
 * phases are added in later milestones as additional prompt() steps.
 */
export async function runAnalysis(cfg: RunConfig): Promise<AnalysisResult> {
  const detection = await detectStack(cfg.installDir);
  const { target, rawModels, modelRef } = await pickAgentModel(cfg);

  const artifacts: string[] = [];
  const emitYaml = createEmitYamlTool(cfg.outDir, (file) =>
    artifacts.push(file),
  );

  const session = await createAnalysisSession({
    installDir: cfg.installDir,
    target,
    rawModels,
    modelRef,
    customTools: [emitYaml],
  });

  session.subscribe((event) => {
    if (cfg.debug) process.stderr.write(`[pi] ${event.type}\n`);
  });

  await session.prompt(buildYamlPrompt(detection));
  return { artifacts };
}
