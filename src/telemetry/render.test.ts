import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import {
  buildOptimizedYaml,
  renderOptimizerReport,
  buildObservedPatch,
  topOpportunity,
} from './render';
import { computeObserved } from './observed';
import { rollup } from './rollup';
import type { RequestRow } from './db';
import type { DetectionResult } from '../detection/index';

function row(p: Partial<RequestRow>): RequestRow {
  return {
    modelId: 'claude-opus-4.6',
    providerId: 'anthropic',
    promptTokens: 900_000,
    completionTokens: 100_000,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    chargeMicroUsd: 5_000_000,
    latencyMs: 200,
    error: null,
    createdAt: '2026-07-10T00:00:00.000Z',
    ...p,
  };
}

const detection: DetectionResult = {
  installDir: '/repo',
  languages: ['node'],
  llmSdks: ['@anthropic-ai/sdk'],
  harness: 'anthropic-sdk',
  hasBitrouterConfig: false,
  agentConfigs: [],
};

const observed = computeObserved(
  rollup([
    row({}),
    row({ chargeMicroUsd: 5_000_000, createdAt: '2026-07-12T00:00:00.000Z' }),
  ]),
  { windowDays: 30, routineShareFor: () => 0.4 },
);

describe('buildOptimizedYaml', () => {
  it('produces parseable YAML with observed providers and a priority model', () => {
    const text = buildOptimizedYaml(observed);
    expect(text).toContain('bitrouter.optimized.yaml');
    const doc = parse(text) as {
      providers: Record<string, unknown>;
      models?: { smart?: { strategy: string; endpoints: unknown[] } };
    };
    expect(doc.providers.anthropic).toBeDefined();
    expect(doc.models?.smart?.strategy).toBe('priority');
    expect((doc.models?.smart?.endpoints ?? []).length).toBeGreaterThan(0);
  });

  it('never emits a raw key — only ${VAR} placeholders', () => {
    const text = buildOptimizedYaml(observed);
    const doc = parse(text) as {
      providers: Record<string, { api_key: string }>;
    };
    for (const p of Object.values(doc.providers)) {
      expect(p.api_key).toMatch(/^\$\{[A-Z0-9_]+\}$/);
    }
  });

  it('carries over the user config (database, server tweaks, other models) and reuses provider creds', () => {
    const currentYaml = `database:
  url: sqlite://./bitrouter.db
server:
  listen: 127.0.0.1:4356
  skip_auth: true
providers:
  anthropic:
    api_base: https://custom.example.com/v1
    api_key: \${MY_ANTHROPIC_KEY}
    models:
      - id: claude-opus-4.6
models:
  legacy:
    strategy: priority
    endpoints:
      - { provider: anthropic, service_id: claude-opus-4.6 }
`;
    const doc = parse(buildOptimizedYaml(observed, currentYaml)) as {
      database?: { url?: string };
      server?: { skip_auth?: boolean };
      providers: Record<string, { api_base?: string; api_key?: string }>;
      models: Record<string, { strategy?: string }>;
    };
    // database carried over — proposing a config without it would stop metering
    expect(doc.database?.url).toBe('sqlite://./bitrouter.db');
    expect(doc.server?.skip_auth).toBe(true);
    // reused the user's real endpoint + placeholder, not an invented default
    expect(doc.providers.anthropic.api_base).toBe(
      'https://custom.example.com/v1',
    );
    expect(doc.providers.anthropic.api_key).toBe('${MY_ANTHROPIC_KEY}');
    // user's other virtual model kept; `smart` added
    expect(doc.models.legacy).toBeDefined();
    expect(doc.models.smart?.strategy).toBe('priority');
  });
});

describe('renderOptimizerReport', () => {
  it('leads with observed dollars and a spend table', () => {
    const md = renderOptimizerReport(observed, detection, false);
    expect(md).toContain('# BitRouter Optimizer (observed)');
    expect(md).toContain('Observed spend');
    expect(md).toContain('anthropic/claude-opus-4.6');
    expect(md).toContain('bitrouter.optimized.yaml');
  });
});

describe('buildObservedPatch', () => {
  it('wraps the estimate under an `observed` key with perModel rows', () => {
    const patch = buildObservedPatch(observed) as {
      observed: { perModel: unknown[]; observedSpendUsd: number };
    };
    expect(patch.observed.perModel.length).toBe(1);
    expect(patch.observed.observedSpendUsd).toBeGreaterThan(0);
  });
});

describe('topOpportunity', () => {
  it('picks the biggest projected saving', () => {
    const top = topOpportunity(observed);
    expect(top?.modelId).toBe('claude-opus-4.6');
  });
});
