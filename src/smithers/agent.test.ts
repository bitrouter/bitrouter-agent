import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildBitRouterSmithersHeaders,
  resolveBitRouterBaseURL,
} from './agent';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('buildBitRouterSmithersHeaders', () => {
  it('maps stable Smithers task context to reward identity headers', () => {
    expect(
      buildBitRouterSmithersHeaders(
        { workflowId: 'release-review' },
        { runId: 'run-1', nodeId: 'analyze', iteration: 2, attempt: 3 },
        {
          benchmarkRunId: 'opt-1',
          phase: 'training',
          explorationTarget: 'key-1',
        },
      ),
    ).toEqual({
      'x-bitrouter-agent-session-id': 'run-1:analyze:2:3',
      'x-bitrouter-benchmark-run-id': 'opt-1',
      'x-bitrouter-exploration-target': 'key-1',
      'x-bitrouter-harness': 'smithers',
      'x-bitrouter-parent-session-id': 'run-1',
      'x-bitrouter-protocol': 'chat',
      'x-bitrouter-trial-id': 'run-1',
      'x-bitrouter-workflow-session': 'run-1',
      'x-smithers-node-id': 'analyze',
      'x-smithers-workflow-id': 'release-review',
    });
  });

  it.each(['baseline', 'holdout'] as const)(
    'omits exploration target during %s',
    (phase) => {
      const headers = buildBitRouterSmithersHeaders(
        { workflowId: 'release-review' },
        { runId: 'run-1', nodeId: 'analyze' },
        { benchmarkRunId: 'opt-1', phase, explorationTarget: 'key-1' },
      );
      expect(headers).not.toHaveProperty('x-bitrouter-exploration-target');
    },
  );

  it('fails closed when stable run or node identity is blank', () => {
    expect(() =>
      buildBitRouterSmithersHeaders(
        { workflowId: 'release-review' },
        { runId: ' ', nodeId: 'analyze' },
        { benchmarkRunId: 'opt-1', phase: 'training' },
      ),
    ).toThrow(/runId/);
    expect(() =>
      buildBitRouterSmithersHeaders(
        { workflowId: 'release-review' },
        { runId: 'run-1', nodeId: '\t' },
        { benchmarkRunId: 'opt-1', phase: 'training' },
      ),
    ).toThrow(/nodeId/);
  });

  it('does not leak identity between concurrent header builds', async () => {
    const [a, b] = await Promise.all([
      Promise.resolve(
        buildBitRouterSmithersHeaders(
          { workflowId: 'workflow-a' },
          { runId: 'run-a', nodeId: 'node-a' },
          { benchmarkRunId: 'opt-a', phase: 'baseline' },
        ),
      ),
      Promise.resolve(
        buildBitRouterSmithersHeaders(
          { workflowId: 'workflow-b' },
          { runId: 'run-b', nodeId: 'node-b' },
          { benchmarkRunId: 'opt-b', phase: 'holdout' },
        ),
      ),
    ]);
    expect(a['x-bitrouter-agent-session-id']).toBe('run-a:node-a:0:0');
    expect(b['x-bitrouter-agent-session-id']).toBe('run-b:node-b:0:0');
  });

  it('resolves the phase workspace base URL from the environment', () => {
    vi.stubEnv('BITROUTER_BASE_URL', 'http://127.0.0.1:4567/v1');
    expect(resolveBitRouterBaseURL()).toBe('http://127.0.0.1:4567/v1');
    expect(resolveBitRouterBaseURL('http://explicit/v1')).toBe(
      'http://explicit/v1',
    );
  });
});
