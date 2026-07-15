import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmitYamlTool } from './emit-yaml';

const VALID = `providers:
  openai:
    api_base: https://api.openai.com/v1
    api_key: \${OPENAI_API_KEY}
    models:
      - id: gpt-4o
models:
  smart:
    strategy: priority
    endpoints:
      - provider: openai
        service_id: gpt-4o
`;

// The extra execute() args (signal, onUpdate, ctx) are unused by this tool.
const NO_CTX = [undefined, undefined, undefined] as unknown as [
  undefined,
  undefined,
  never,
];

describe('emit_bitrouter_yaml tool', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'emit-test-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes a validated yaml to <outDir>/bitrouter.yaml and reports it', async () => {
    const emitted: string[] = [];
    const tool = createEmitYamlTool(dir, (f) => emitted.push(f));
    const res = await tool.execute('t1', { yaml: VALID }, ...NO_CTX);

    const target = path.join(dir, 'bitrouter.yaml');
    expect(emitted).toEqual([target]);
    await expect(readFile(target, 'utf8')).resolves.toContain(
      'strategy: priority',
    );
    expect(JSON.stringify(res.content)).toContain('Wrote');
  });

  it('does not write when validation fails, and returns the errors', async () => {
    const emitted: string[] = [];
    const tool = createEmitYamlTool(dir, (f) => emitted.push(f));
    const res = await tool.execute(
      't2',
      { yaml: 'providers:\n  - [unclosed\n' },
      ...NO_CTX,
    );

    expect(emitted).toEqual([]);
    await expect(access(path.join(dir, 'bitrouter.yaml'))).rejects.toBeTruthy();
    expect(JSON.stringify(res.content)).toContain('Validation failed');
  });
});
