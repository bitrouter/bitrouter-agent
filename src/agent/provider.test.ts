import { describe, it, expect } from 'vitest';
import { resolveTarget } from './target';
import {
  discoverModels,
  selectModelId,
  pickAgentModel,
  BitrouterUnreachableError,
} from './provider';
import type { RawModel } from './models';
import type { RunConfig } from '../config';

function mockFetch(models: RawModel[], ok = true): typeof fetch {
  return (async () => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => ({ data: models }),
  })) as unknown as typeof fetch;
}

const cfg: RunConfig = {
  installDir: '/tmp',
  outDir: '/tmp',
  target: 'local',
  yes: true,
  offline: false,
  debug: false,
  windowDays: 30,
  minRequests: 20,
};

describe('resolveTarget', () => {
  it('defaults local to 127.0.0.1:4356/v1', () => {
    const t = resolveTarget('local', {});
    expect(t.baseUrl).toBe('http://127.0.0.1:4356/v1');
    expect(t.mode).toBe('local');
  });

  it('cloud uses api.bitrouter.ai/v1', () => {
    expect(resolveTarget('cloud', {}).baseUrl).toBe(
      'https://api.bitrouter.ai/v1',
    );
  });

  it('BITROUTER_BASE_URL overrides and strips trailing slash', () => {
    const t = resolveTarget('local', {
      BITROUTER_BASE_URL: 'http://localhost:9999/v1/',
    });
    expect(t.baseUrl).toBe('http://localhost:9999/v1');
  });

  it('BITROUTER_TARGET env overrides the mode', () => {
    expect(resolveTarget('local', { BITROUTER_TARGET: 'cloud' }).mode).toBe(
      'cloud',
    );
  });
});

describe('selectModelId', () => {
  it('honors an explicit model, prefixing bitrouter/', () => {
    expect(selectModelId([], 'foo/bar')).toBe('bitrouter/foo/bar');
    expect(selectModelId([], 'bitrouter/foo/bar')).toBe('bitrouter/foo/bar');
  });

  it('prefers a capable model over a mini one', () => {
    const id = selectModelId([
      { id: 'openai/gpt-4o-mini' },
      { id: 'anthropic/claude-sonnet-4.6' },
    ]);
    expect(id).toBe('bitrouter/anthropic/claude-sonnet-4.6');
  });

  it('falls back to the first model when none preferred', () => {
    expect(selectModelId([{ id: 'x/unknown' }])).toBe('bitrouter/x/unknown');
  });

  it('throws when no models discovered', () => {
    expect(() => selectModelId([])).toThrow();
  });
});

describe('pickAgentModel / discoverModels', () => {
  it('discovers and picks a capable model', async () => {
    const { modelRef } = await pickAgentModel(
      cfg,
      mockFetch([{ id: 'openai/gpt-5.4' }, { id: 'x/tiny' }]),
    );
    expect(modelRef).toBe('bitrouter/openai/gpt-5.4');
  });

  it('wraps an unreachable endpoint with an actionable error', async () => {
    const t = resolveTarget('local', {});
    await expect(
      discoverModels(t, mockFetch([], false)),
    ).rejects.toBeInstanceOf(BitrouterUnreachableError);
  });
});
