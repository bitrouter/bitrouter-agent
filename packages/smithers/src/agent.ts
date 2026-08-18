import { createOpenAI } from '@ai-sdk/openai';
import { OpenAIAgent } from '@smithers-orchestrator/agents';

export type SmithersPolicyPhase = 'baseline' | 'training' | 'holdout';

export interface SmithersTaskContext {
  runId?: string;
  nodeId?: string;
  iteration?: number;
  attempt?: number;
}

export interface SmithersIdentityOptions {
  workflowId: string;
}

export interface SmithersPolicyRuntime {
  benchmarkRunId: string;
  phase: SmithersPolicyPhase;
  explorationTarget?: string;
}

export interface BitRouterSmithersAgentOptions extends SmithersIdentityOptions {
  model: string;
  baseURL?: string;
  apiKey?: string;
  /** Smithers OpenAIAgent options other than provider/model settings. */
  agentOptions?: Record<string, unknown>;
}

export interface SmithersGenerateOptions extends Record<string, unknown> {
  taskContext?: SmithersTaskContext;
}

function required(value: string | undefined, name: string): string {
  const normalized = value?.trim();
  if (!normalized) throw new Error(`Smithers ${name} must be non-empty`);
  return normalized;
}

function nonNegativeInteger(value: number | undefined): number {
  return Number.isInteger(value) && (value ?? -1) >= 0 ? (value as number) : 0;
}

export function buildBitRouterSmithersHeaders(
  identity: SmithersIdentityOptions,
  taskContext: SmithersTaskContext,
  runtime: SmithersPolicyRuntime,
): Record<string, string> {
  const workflowId = required(identity.workflowId, 'workflowId');
  const runId = required(taskContext.runId, 'runId');
  const nodeId = required(taskContext.nodeId, 'nodeId');
  const benchmarkRunId = required(runtime.benchmarkRunId, 'benchmarkRunId');
  const iteration = nonNegativeInteger(taskContext.iteration);
  const attempt = nonNegativeInteger(taskContext.attempt);
  const headers: Record<string, string> = {
    'x-bitrouter-agent-session-id': `${runId}:${nodeId}:${iteration}:${attempt}`,
    'x-bitrouter-benchmark-run-id': benchmarkRunId,
    'x-bitrouter-harness': 'smithers',
    'x-bitrouter-parent-session-id': runId,
    'x-bitrouter-protocol': 'chat',
    'x-bitrouter-trial-id': runId,
    'x-bitrouter-workflow-session': runId,
    'x-smithers-node-id': nodeId,
    'x-smithers-workflow-id': workflowId,
  };
  const target = runtime.explorationTarget?.trim();
  if (runtime.phase === 'training' && target) {
    headers['x-bitrouter-exploration-target'] = target;
  }
  return headers;
}

function runtimeFromEnvironment(): SmithersPolicyRuntime {
  const phase = process.env.BITROUTER_POLICY_PHASE;
  if (phase !== 'baseline' && phase !== 'training' && phase !== 'holdout') {
    throw new Error(
      'BITROUTER_POLICY_PHASE must be baseline, training, or holdout',
    );
  }
  return {
    benchmarkRunId: required(
      process.env.BITROUTER_BENCHMARK_RUN_ID,
      'benchmarkRunId',
    ),
    phase,
    explorationTarget: process.env.BITROUTER_EXPLORATION_TARGET,
  };
}

export function resolveBitRouterBaseURL(explicit?: string): string {
  return (
    explicit ?? process.env.BITROUTER_BASE_URL ?? 'http://127.0.0.1:4356/v1'
  );
}

/**
 * Create a Smithers-compatible in-process agent whose every provider request
 * carries the current task's stable reward identity. A fresh provider is built
 * per invocation, so concurrent Smithers runs cannot share mutable headers.
 */
export function createBitRouterSmithersAgent(
  options: BitRouterSmithersAgentOptions,
): { generate(args?: SmithersGenerateOptions): Promise<unknown> } {
  return {
    async generate(args: SmithersGenerateOptions = {}): Promise<unknown> {
      const headers = buildBitRouterSmithersHeaders(
        options,
        args.taskContext ?? {},
        runtimeFromEnvironment(),
      );
      const provider = createOpenAI({
        baseURL: resolveBitRouterBaseURL(options.baseURL),
        apiKey: options.apiKey ?? 'bitrouter-local',
        headers,
      });
      const agent = new OpenAIAgent({
        ...options.agentOptions,
        model: provider.chat(options.model),
      } as ConstructorParameters<typeof OpenAIAgent>[0]);
      return agent.generate(args as Parameters<(typeof agent)['generate']>[0]);
    },
  };
}
