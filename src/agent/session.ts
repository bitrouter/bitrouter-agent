import {
  createAgentSession,
  ModelRegistry,
  AuthStorage,
  DefaultResourceLoader,
  SessionManager,
  getAgentDir,
  type AgentSession,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { Target } from './target';
import { mapToProviderModel, type RawModel } from './models';
import { ANALYSIS_SYSTEM_PROMPT } from './prompts';

/** Read-only built-in tools the agent is allowed to use. */
const READONLY_TOOLS = ['read', 'grep', 'find', 'ls'];

export interface AnalysisSessionArgs {
  installDir: string;
  target: Target;
  rawModels: RawModel[];
  /** `bitrouter/<id>` reference chosen for the agent's own model. */
  modelRef: string;
  customTools: ToolDefinition[];
  /** Override the system prompt (defaults to ANALYSIS_SYSTEM_PROMPT). */
  systemPrompt?: string;
}

/**
 * Build a pi agent session whose model is routed through BitRouter and whose
 * only tools are read-only exploration plus the supplied emit_* tools. Uses the
 * manual `ModelRegistry` path (no extension), which is robust and lets us pass
 * the resolved model up front.
 */
export async function createAnalysisSession(
  args: AnalysisSessionArgs,
): Promise<AgentSession> {
  const registry = ModelRegistry.inMemory(AuthStorage.inMemory());
  // pi requires an apiKey when models are defined; a local skip_auth daemon
  // ignores the value on loopback, so a placeholder is fine when no brvk_ key
  // is set.
  registry.registerProvider('bitrouter', {
    baseUrl: args.target.baseUrl,
    api: 'openai-completions',
    apiKey: args.target.apiKey ?? 'bitrouter-local',
    authHeader: true,
    models: args.rawModels.map(mapToProviderModel),
  });

  const rawId = args.modelRef.replace(/^bitrouter\//, '');
  const available = registry.getAvailable();
  const model = available.find((m) => m.id === rawId) ?? available[0];
  if (!model) throw new Error('bitrouter provider registered no models');

  const resourceLoader = new DefaultResourceLoader({
    cwd: args.installDir,
    agentDir: getAgentDir(),
    systemPrompt: args.systemPrompt ?? ANALYSIS_SYSTEM_PROMPT,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });

  const customToolNames = args.customTools.map((t) => t.name);
  const { session } = await createAgentSession({
    model,
    modelRegistry: registry,
    cwd: args.installDir,
    sessionManager: SessionManager.inMemory(args.installDir),
    resourceLoader,
    tools: [...READONLY_TOOLS, ...customToolNames],
    customTools: args.customTools,
  });
  return session;
}
