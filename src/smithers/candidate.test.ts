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
  '      enabled: false',
  '      explore_enabled: false',
  '      max_downgraded_requests_per_session: 3',
  '',
].join('\n');

describe('validateFrozenCandidate', () => {
  it('requires the exact target to be frozen to economy with exploration disabled', () => {
    expect(validateFrozenCandidate(valid, 'smithers', 'key-a')).toEqual({
      policyName: 'smithers',
      requestKey: 'key-a',
      lockedTier: 'economy',
      learnerEnabled: false,
      exploreEnabled: false,
      maxDowngradedRequestsPerSession: 3,
      sha256: createHash('sha256').update(valid).digest('hex'),
    });
    expect(() => validateFrozenCandidate(valid, 'smithers', 'key-b')).toThrow(
      'target request key is not locked to economy: key-b',
    );
  });

  it('rejects an exploratory or malformed candidate', () => {
    expect(() =>
      validateFrozenCandidate(
        valid.replace('enabled: false', 'enabled: true'),
        'smithers',
        'key-a',
      ),
    ).toThrow('frozen candidate must disable adequacy learning');
    expect(() =>
      validateFrozenCandidate(
        valid.replace('explore_enabled: false', 'explore_enabled: true'),
        'smithers',
        'key-a',
      ),
    ).toThrow('frozen candidate must disable exploration');
    expect(() =>
      validateFrozenCandidate(
        valid.replace('max_downgraded_requests_per_session: 3', ''),
        'smithers',
        'key-a',
      ),
    ).toThrow('frozen candidate must cap downgraded requests per session');
    expect(() =>
      validateFrozenCandidate('policies: []\n', 'smithers', 'key-a'),
    ).toThrow('candidate policies must be a mapping');
  });
});
