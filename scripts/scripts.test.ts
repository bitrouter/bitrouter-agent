import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEligible, collectProviders } from './sync-registry';

const pexec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));

describe('registry eligibility (AC-3.2)', () => {
  it('excludes BitRouter Cloud, every gateway, and anything not active', () => {
    expect(
      isEligible({ id: 'openai', kind: 'first_party', status: 'active' }),
    ).toBe(true);
    expect(isEligible({ id: 'deepseek', kind: null, status: 'active' })).toBe(
      true,
    );
    expect(
      isEligible({ id: 'bitrouter', kind: 'cloud', status: 'active' }),
    ).toBe(false);
    expect(
      isEligible({ id: 'openrouter', kind: 'gateway', status: 'active' }),
    ).toBe(false);
    expect(
      isEligible({ id: 'byteplus', kind: 'cloud', status: 'staging' }),
    ).toBe(false);
    expect(isEligible({ id: 'x', kind: null, status: 'staging' })).toBe(false);
  });

  it('never lets an excluded provider win the cheapest-blended race', () => {
    const { prices, skipped } = collectProviders([
      {
        id: 'bitrouter',
        kind: 'cloud',
        status: 'active',
        models: [
          {
            id: 'a/b',
            pricing: {
              input_tokens: { no_cache: 0.01 },
              output_tokens: { text: 0.01 },
            },
          },
        ],
      },
      {
        id: 'anthropic',
        kind: 'first_party',
        status: 'active',
        models: [
          {
            id: 'a/b',
            pricing: {
              input_tokens: { no_cache: 5 },
              output_tokens: { text: 25 },
            },
          },
        ],
      },
    ]);
    // The cloud reseller is 500x cheaper and must still lose.
    expect(prices['a/b'].provider).toBe('anthropic');
    expect(skipped.map((s) => s.id)).toEqual(['bitrouter']);
  });
});

describe('compat checker exit codes', () => {
  it('exits 2 (retryable) when the schema cannot be fetched, not 1', async () => {
    await expect(
      pexec(process.execPath, [path.join(here, 'check-bitrouter-compat.mjs')], {
        env: {
          ...process.env,
          BITROUTER_SCHEMA_URL: '/nonexistent-schema.json',
        },
      }),
    ).rejects.toMatchObject({ code: 2 });
  });

  it('exits 1 (a real finding) when the router leaves supportedRange', async () => {
    const { writeFile, mkdtemp } = await import('node:fs/promises');
    const os = await import('node:os');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'compat-'));
    const file = path.join(dir, 'schema.json');
    await writeFile(
      file,
      JSON.stringify({
        $id: 'https://bitrouter.dev/schema/v9.9.9/config.schema.json',
      }),
      'utf8',
    );
    await expect(
      pexec(process.execPath, [path.join(here, 'check-bitrouter-compat.mjs')], {
        env: { ...process.env, BITROUTER_SCHEMA_URL: file },
      }),
    ).rejects.toMatchObject({ code: 1 });
  });
});
