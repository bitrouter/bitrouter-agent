import { describe, it, expect } from 'vitest';
import { redactSecrets, findSecretLiterals } from './secrets';

describe('findSecretLiterals', () => {
  it('flags literal keys but not ${VAR} placeholders', () => {
    expect(findSecretLiterals('api_key: ${OPENAI_API_KEY}\n')).toEqual([]);
    expect(
      findSecretLiterals('    api_key: sk-abc1234567890abcdef\n').length,
    ).toBeGreaterThan(0);
    expect(
      findSecretLiterals('  api_key: brvk_live_99998888\n').length,
    ).toBeGreaterThan(0);
  });

  it('flags inline provider-key shapes anywhere (even in comments)', () => {
    expect(
      findSecretLiterals('# leftover sk-ABCDEFGHIJKLMNOPQRST here').length,
    ).toBeGreaterThan(0);
  });

  it('does not flag empty values or non-secret keys', () => {
    expect(
      findSecretLiterals('api_key:\nmax_tokens: 4096\nservice_id: gpt-4o\n'),
    ).toEqual([]);
  });

  it('never reveals the secret value in the descriptor', () => {
    const hits = findSecretLiterals('api_key: sk-supersecretvalue123456\n');
    expect(hits.join()).not.toContain('supersecret');
  });
});

describe('redactSecrets', () => {
  it('redacts literal keys, preserves placeholders and structure', () => {
    const input = `providers:
  openai:
    api_key: sk-realkey1234567890
  anthropic:
    api_key: \${ANTHROPIC_API_KEY}
`;
    const out = redactSecrets(input);
    expect(out).not.toContain('sk-realkey');
    expect(out).toContain('${REDACTED}');
    expect(out).toContain('${ANTHROPIC_API_KEY}');
    expect(out).toContain('openai:');
  });

  it('is a no-op on already-safe config', () => {
    const safe = 'api_key: ${OPENAI_API_KEY}\nmodel: gpt-4o\n';
    expect(redactSecrets(safe)).toBe(safe);
  });
});
