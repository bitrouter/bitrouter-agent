import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Arguments } from 'yargs';
import type { RunConfig } from '../config';
import { resolveSmithersOptimizeConfig } from './config';

const base: RunConfig = {
  installDir: '/workspace',
  outDir: '/artifacts',
  target: 'local',
  yes: true,
  offline: false,
  debug: false,
  windowDays: 30,
  minRequests: 10,
};

describe('resolveSmithersOptimizeConfig', () => {
  it('leaves the existing observed optimizer unchanged without Smithers flags', () => {
    expect(resolveSmithersOptimizeConfig({} as Arguments, base)).toBeNull();
  });

  it('resolves a complete Smithers optimizer invocation', () => {
    const result = resolveSmithersOptimizeConfig(
      {
        'smithers-workflow': 'eval/workflow.tsx',
        'smithers-cases': 'eval/cases.jsonl',
        'smithers-training-cases': 'eval/train.jsonl',
        'bitrouter-config': 'bitrouter.yaml',
        'smithers-suite': 'release',
        'smithers-bin': './node_modules/.bin/smithers',
        'smithers-arg': ['--loader', 'tsx'],
        'bitrouter-bin': '/bin/bitrouter',
        'max-training-episodes': 2,
        'base-port': 45000,
        'max-quality-drop': 0.04,
        'min-cost-reduction': 0.25,
      } as unknown as Arguments,
      base,
    );
    expect(result).toMatchObject({
      workflow: path.join('/workspace', 'eval/workflow.tsx'),
      evaluationCases: path.join('/workspace', 'eval/cases.jsonl'),
      trainingCases: path.join('/workspace', 'eval/train.jsonl'),
      bitrouterConfig: path.join('/workspace', 'bitrouter.yaml'),
      bitrouterBin: '/bin/bitrouter',
      smithersBin: path.join('/workspace', 'node_modules/.bin/smithers'),
      smithersArgs: ['--loader', 'tsx'],
      suite: 'release',
      outDir: '/artifacts',
      maxTrainingEpisodes: 2,
      basePort: 45000,
      thresholds: { maxQualityDrop: 0.04, minCostReduction: 0.25 },
    });
  });

  it('requires the workflow, eval cases and BitRouter config together', () => {
    expect(() =>
      resolveSmithersOptimizeConfig(
        { 'smithers-workflow': 'workflow.tsx' } as unknown as Arguments,
        base,
      ),
    ).toThrow('--smithers-cases');
  });

  it('resolves the real 4/3/4 MVP cost, privacy, provenance, and budget contract', () => {
    expect(
      resolveSmithersOptimizeConfig(
        {
          'smithers-workflow': 'examples/workflow.tsx',
          'smithers-cases': 'prepared/evaluation.cases.jsonl',
          'smithers-training-cases': 'prepared/training.cases.jsonl',
          'smithers-private-data': 'prepared/private',
          'smithers-provenance-path': [
            'examples/workflow.tsx',
            '/src/smithers/examples/swe-evo/harness/score_instance.py',
          ],
          'bitrouter-config': 'examples/bitrouter.yaml',
          'strong-route': 'openai-codex:gpt-5.6-sol',
          'economy-route': 'bitrouter:moonshotai/kimi-k2.7-code',
          'strong-input-usd-per-million': 5,
          'strong-cache-read-usd-per-million': 0.5,
          'strong-cache-write-usd-per-million': 5,
          'strong-output-usd-per-million': 30,
          'max-cloud-debit-usd': 5,
          'max-cloud-case-usd': 1,
          'min-evaluation-cases': 4,
          'max-evaluation-cases': 4,
          'max-quality-drop': 0,
        } as unknown as Arguments,
        base,
      ),
    ).toMatchObject({
      privateDataSource: '/workspace/prepared/private',
      provenancePaths: [
        '/workspace/examples/workflow.tsx',
        '/src/smithers/examples/swe-evo/harness/score_instance.py',
      ],
      cloudBudgetMicroUsd: 5_000_000,
      cloudCaseBoundMicroUsd: 1_000_000,
      minEvaluationCases: 4,
      maxEvaluationCases: 4,
      thresholds: { maxQualityDrop: 0, minCostReduction: 0.2 },
      costPolicy: {
        strong: {
          route: 'openai-codex:gpt-5.6-sol',
          providerId: 'openai-codex',
          modelId: 'gpt-5.6-sol',
          rates: {
            uncachedInput: 5,
            cacheRead: 0.5,
            cacheWrite: 5,
            output: 30,
          },
        },
        economy: {
          route: 'bitrouter:moonshotai/kimi-k2.7-code',
          providerId: 'bitrouter',
          modelId: 'moonshotai/kimi-k2.7-code',
          reconciliationRates: {
            ambient: { uncachedInput: 0.84, output: 3.99 },
            bitrouter: { uncachedInput: 0.7125, output: 3 },
          },
        },
      },
    });
  });

  it('rejects invalid route and budget/rate numbers', () => {
    const required = {
      'smithers-workflow': 'workflow.tsx',
      'smithers-cases': 'cases.jsonl',
      'bitrouter-config': 'bitrouter.yaml',
    };
    expect(() =>
      resolveSmithersOptimizeConfig(
        {
          ...required,
          'strong-route': 'missing-provider',
        } as unknown as Arguments,
        base,
      ),
    ).toThrow('--strong-route must be provider:model');
    expect(() =>
      resolveSmithersOptimizeConfig(
        { ...required, 'max-cloud-debit-usd': -1 } as unknown as Arguments,
        base,
      ),
    ).toThrow('--max-cloud-debit-usd must be non-negative');
    expect(() =>
      resolveSmithersOptimizeConfig(
        {
          ...required,
          'strong-output-usd-per-million': Number.POSITIVE_INFINITY,
        } as unknown as Arguments,
        base,
      ),
    ).toThrow('--strong-output-usd-per-million must be non-negative');
  });

  it.each([
    ['smithers-suite', 'release'],
    ['smithers-bin', 'smithers'],
    ['smithers-arg', ['--loader', 'tsx']],
    ['bitrouter-bin', 'bitrouter'],
    ['request-key', 'smithers|chat|node'],
    ['max-training-episodes', 2],
    ['base-port', 45000],
    ['min-evaluation-cases', 20],
    ['max-evaluation-cases', 30],
    ['max-quality-drop', 0.05],
    ['min-cost-reduction', 0.2],
    ['process-timeout-ms', 1000],
    ['smithers-private-data', 'private'],
    ['smithers-provenance-path', ['workflow.tsx']],
    ['strong-route', 'openai-codex:gpt-5.6-sol'],
    ['economy-route', 'bitrouter:moonshotai/kimi-k2.7-code'],
    ['strong-input-usd-per-million', 5],
    ['strong-cache-read-usd-per-million', 0.5],
    ['strong-cache-write-usd-per-million', 5],
    ['strong-output-usd-per-million', 30],
    ['max-cloud-debit-usd', 5],
    ['max-cloud-case-usd', 1],
  ])('treats --%s as a Smithers-mode request', (flag, value) => {
    expect(() =>
      resolveSmithersOptimizeConfig(
        { [flag]: value } as unknown as Arguments,
        base,
      ),
    ).toThrow('--smithers-workflow');
  });
});
