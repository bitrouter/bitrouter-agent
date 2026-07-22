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
  ])('treats --%s as a Smithers-mode request', (flag, value) => {
    expect(() =>
      resolveSmithersOptimizeConfig(
        { [flag]: value } as unknown as Arguments,
        base,
      ),
    ).toThrow('--smithers-workflow');
  });
});
