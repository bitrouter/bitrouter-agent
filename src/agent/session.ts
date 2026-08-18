import {
  createAgentSession,
  ModelRuntime,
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

/**
 * A no-op credential store. `ModelRuntime.create()` otherwise instantiates a
 * FILE-backed store and writes `<agentDir>/auth.json` on construction — which
 * would break the wizard's zero-write invariant (we write only inside
 * `--out-dir`). We never log in to a provider: the `bitrouter` provider is
 * registered in-process with an explicit `apiKey`, so nothing needs persisting.
 *
 * pi does not export the `CredentialStore` type (it lives in `@earendil-works/
 * pi-ai`, which consumers cannot resolve — pi nests it via npm-shrinkwrap), so
 * the shape is declared inline; it is accepted structurally. Note the removal
 * method is `delete`, not `remove`.
 */
const NO_CREDENTIALS = {
  read: async () => undefined,
  list: async () => [],
  modify: async (
    _providerId: string,
    fn: (current: undefined) => Promise<unknown>,
  ) => fn(undefined),
  delete: async () => {},
};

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
 * manual `ModelRuntime` path (no extension), which is robust and lets us pass
 * the resolved model up front.
 *
 * The runtime is created fully offline and stateless: no credential file, no
 * `~/.pi/agent/models.json`, and no catalog fetch. Everything it routes to comes
 * from the `bitrouter` provider registered below.
 */
export async function createAnalysisSession(
  args: AnalysisSessionArgs,
): Promise<AgentSession> {
  const runtime = await ModelRuntime.create({
    credentials: NO_CREDENTIALS as never,
    modelsPath: null, // ignore ~/.pi/agent/models.json
    allowModelNetwork: false, // no catalog fetch
    refreshOnCreate: false,
  });
  // pi requires an apiKey when models are defined; a local skip_auth daemon
  // ignores the value on loopback, so a placeholder is fine when no brvk_ key
  // is set.
  runtime.registerProvider('bitrouter', {
    baseUrl: args.target.baseUrl,
    api: 'openai-completions',
    apiKey: args.target.apiKey ?? 'bitrouter-local',
    authHeader: true,
    models: args.rawModels.map(mapToProviderModel),
  });

  const rawId = args.modelRef.replace(/^bitrouter\//, '');
  // `getModels` is the synchronous read of the registered set. (`getAvailable`
  // became async in pi 0.84 and performs auth checks we neither need nor want.)
  const available = runtime.getModels('bitrouter');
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
    modelRuntime: runtime,
    cwd: args.installDir,
    sessionManager: SessionManager.inMemory(args.installDir),
    resourceLoader,
    tools: [...READONLY_TOOLS, ...customToolNames],
    customTools: args.customTools,
  });
  return session;
}
