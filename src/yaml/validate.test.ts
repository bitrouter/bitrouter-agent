import { describe, it, expect } from 'vitest';
import { validateBitrouterYaml } from './validate';

const VALID = `
server:
  listen: 127.0.0.1:4356
providers:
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

describe('validateBitrouterYaml', () => {
  it('accepts a well-formed config (placeholders and all)', async () => {
    const r = await validateBitrouterYaml(VALID);
    expect(r.ok).toBe(true);
  });

  it('rejects broken YAML syntax', async () => {
    const r = await validateBitrouterYaml('providers:\n  - [unclosed\n');
    expect(r.ok).toBe(false);
    expect(r.validator).toBe('structural');
  });

  it('rejects a config with neither providers nor models', async () => {
    const r = await validateBitrouterYaml('foo: bar\n');
    expect(r.ok).toBe(false);
  });

  it('rejects a non-mapping document', async () => {
    const r = await validateBitrouterYaml('- just\n- a\n- list\n');
    expect(r.ok).toBe(false);
  });
});
