import { describe, it, expect } from 'vitest';
import {
  resolveTarget,
  baseUrlFromListen,
  ensureV1,
  LOCAL_DEFAULT,
} from './target';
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
  yes: true,
  offline: false,
  debug: false,
  windowDays: 30,
  minRequests: 20,
};

describe('resolveTarget (self-hosted only)', () => {
  it('BITROUTER_BASE_URL wins and strips the trailing slash', async () => {
    const t = await resolveTarget({
      env: { BITROUTER_BASE_URL: 'http://localhost:9999/v1/' },
    });
    expect(t.baseUrl).toBe('http://localhost:9999/v1');
    expect(t.source).toBe('env');
    expect(t.mode).toBe('local');
  });

  it('falls back to loopback when no binary is installed', async () => {
    const t = await resolveTarget({ env: { PATH: '' } });
    expect(t.baseUrl).toBe(LOCAL_DEFAULT);
    expect(t.source).toBe('default');
  });

  it('passes BITROUTER_API_KEY through unconditionally (no cloud key-drop)', async () => {
    const t = await resolveTarget({
      env: { BITROUTER_BASE_URL: 'http://x/v1', BITROUTER_API_KEY: 'brvk_x' },
    });
    expect(t.apiKey).toBe('brvk_x');
    expect(t.authHeader).toBe(true);
  });

  it('appends the required /v1 suffix — the bare root 404s', async () => {
    const t = await resolveTarget({
      env: { BITROUTER_BASE_URL: 'http://localhost:4356' },
    });
    expect(t.baseUrl).toBe('http://localhost:4356/v1');
    expect(ensureV1('http://x:1/v1')).toBe('http://x:1/v1');
    expect(ensureV1('http://x:1/')).toBe('http://x:1/v1');
  });

  it('rewrites a 0.0.0.0 listen host to 127.0.0.1', () => {
    expect(baseUrlFromListen('0.0.0.0:4356')).toBe('http://127.0.0.1:4356/v1');
    expect(baseUrlFromListen('127.0.0.1:9999')).toBe(
      'http://127.0.0.1:9999/v1',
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

  it('wraps an unreachable endpoint with an actionable error naming real commands', async () => {
    const t = await resolveTarget({ env: { PATH: '' } });
    await expect(
      discoverModels(t, mockFetch([], false)),
    ).rejects.toBeInstanceOf(BitrouterUnreachableError);
    await expect(discoverModels(t, mockFetch([], false))).rejects.toThrow(
      /bitrouter cloud login/,
    );
    await expect(discoverModels(t, mockFetch([], false))).rejects.not.toThrow(
      /bitrouter auth login/,
    );
  });

  it('skips a listed-but-unroutable model and preflights the next', async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: 'openai/gpt-5.4' }, { id: 'x/tiny' }],
          }),
        };
      }
      const body = JSON.parse(String(init?.body)) as { model: string };
      seen.push(body.model);
      const ok = body.model === 'x/tiny';
      return { ok, status: ok ? 200 : 404, json: async () => ({}) };
    }) as unknown as typeof fetch;

    const { modelRef } = await pickAgentModel(cfg, fetchImpl);
    expect(seen).toEqual(['openai/gpt-5.4', 'x/tiny']);
    expect(modelRef).toBe('bitrouter/x/tiny');
  });
});
