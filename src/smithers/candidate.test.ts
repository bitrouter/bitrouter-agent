import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateFrozenCandidate } from './candidate';

const valid = [
  'lockfileVersion: 1',
  'policies:',
  '  smithers:',
  '    routes:',
  '      key-a: economy',
  '    adequacy:',
  '      enabled: true',
  '      explore_enabled: false',
  '',
].join('\n');

describe('validateFrozenCandidate', () => {
  it('requires the exact target to be frozen to economy with exploration disabled', () => {
    expect(validateFrozenCandidate(valid, 'smithers', 'key-a')).toEqual({
      policyName: 'smithers',
      requestKey: 'key-a',
      lockedTier: 'economy',
      exploreEnabled: false,
      sha256: createHash('sha256').update(valid).digest('hex'),
    });
    expect(() => validateFrozenCandidate(valid, 'smithers', 'key-b')).toThrow(
      'target request key is not locked to economy: key-b',
    );
  });

  it('rejects an exploratory or malformed candidate', () => {
    expect(() =>
      validateFrozenCandidate(
        valid.replace('explore_enabled: false', 'explore_enabled: true'),
        'smithers',
        'key-a',
      ),
    ).toThrow('frozen candidate must disable exploration');
    expect(() => validateFrozenCandidate('policies: []\n', 'smithers', 'key-a')).toThrow(
      'candidate policies must be a mapping',
    );
  });
});
