import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

describe('real SWE-EVO BitRouter config', () => {
  it('pins the direct Codex service id to the Responses protocol', async () => {
    const config = parse(
      await readFile(
        path.resolve('examples/smithers-swe-evo/bitrouter.yaml'),
        'utf8',
      ),
    ) as Record<string, any>;

    expect(config.providers['openai-codex'].api_protocol).toEqual([
      { '*': 'responses' },
    ]);
    expect(config.presets.smithers).toEqual({
      model: 'openai-codex:gpt-5.6-sol',
      policy: 'smithers',
    });
  });
});
