import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmitEstimateTool, createPriceLookupTool } from './pricing';

const NO_CTX = [undefined, undefined, undefined] as unknown as [
  undefined,
  undefined,
  never,
];

describe('emit_estimate tool', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'est-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes a rate card into .bitrouter/analysis.json', async () => {
    const emitted: string[] = [];
    const tool = createEmitEstimateTool(dir, (f) => emitted.push(f));
    await tool.execute(
      't',
      { models: [{ id: 'openai/gpt-5.4', routineShare: 0.6 }] },
      ...NO_CTX,
    );
    const file = path.join(dir, '.bitrouter', 'analysis.json');
    expect(emitted).toEqual([file]);
    const json = JSON.parse(await readFile(file, 'utf8'));
    expect(json.schemaVersion).toBe(1);
    expect(json.estimate.perModel[0].current).toBe('openai/gpt-5.4');
    expect(typeof json.estimate.blendedReductionPct).toBe('number');
    expect(json.estimate.blendedReductionPct).toBeGreaterThan(0);
  });
});

describe('registry_price_lookup tool', () => {
  it('returns current price + cheapest open alternative', async () => {
    const tool = createPriceLookupTool();
    const res = await tool.execute(
      't',
      { modelId: 'openai/gpt-5.4' },
      ...NO_CTX,
    );
    const text = (res.content as Array<{ text?: string }>)
      .map((c) => c.text ?? '')
      .join('');
    expect(text).toContain('cheapestOpenAlt');
    expect(text).toContain('openai/gpt-5.4');
  });
});
