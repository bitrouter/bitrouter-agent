import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { staticScan } from './scan';

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/sample-agent-app',
);

describe('staticScan', () => {
  it('finds both models with their call-sites, and judges nothing else', async () => {
    const r = await staticScan(fixture);
    const ids = r.models.map((m) => m.bareId);
    expect(ids).toEqual(
      expect.arrayContaining(['gpt-4o-mini', 'claude-opus-4-6']),
    );

    const claude = r.models.find((m) => m.bareId === 'claude-opus-4-6');
    expect(claude?.registryId).toBe('anthropic/claude-opus-4.6');
    expect(claude?.callSites[0]).toMatch(/plan\.ts:/);

    const gpt = r.models.find((m) => m.bareId === 'gpt-4o-mini');
    expect(gpt?.callSites[0]).toMatch(/summarize\.ts:/);
    // `gpt-4o-mini` is absent from BitRouter's curated registry — the scan must
    // not invent a class or a routine share for it (or for anything else).
    expect(gpt?.registryId).toBeUndefined();
    expect(JSON.stringify(r)).not.toMatch(/routineShare|callClass/);
  });
});
