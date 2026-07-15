import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectStack } from './index';

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/sample-agent-app',
);

describe('detectStack', () => {
  it('finds the LLM SDKs in the sample agent app', async () => {
    const r = await detectStack(fixture);
    expect(r.languages).toContain('node');
    expect(r.llmSdks).toEqual(
      expect.arrayContaining(['openai', '@anthropic-ai/sdk']),
    );
    expect(['openai-sdk', 'anthropic-sdk']).toContain(r.harness);
    expect(r.hasBitrouterConfig).toBe(false);
  });

  it('returns unknown harness for an empty dir', async () => {
    const r = await detectStack(path.dirname(fixture)); // fixtures/ itself
    expect(r.harness).toBe('unknown');
    expect(r.llmSdks).toEqual([]);
  });
});
