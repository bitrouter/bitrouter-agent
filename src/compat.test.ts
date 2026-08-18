import { describe, it, expect } from 'vitest';
import { checkCompat, parseVersion, supportedRange } from './compat';

describe('compatibility contract (AC-1.6)', () => {
  it('declares a supported range in package.json', () => {
    expect(supportedRange(import.meta.url)).toBe('>=1.0.0-alpha.26 <1.1.0');
  });

  it('parses the router version banner', () => {
    expect(parseVersion('bitrouter 1.0.0-alpha.26\n')).toBe('1.0.0-alpha.26');
    expect(parseVersion('nothing here')).toBeNull();
  });

  it('warns — never fails — when no binary is installed', async () => {
    const r = await checkCompat(import.meta.url, { PATH: '' });
    expect(r.detected).toBeNull();
    expect(r.inRange).toBeNull();
    expect(r.warning).toMatch(/No `bitrouter` binary found/);
  });
});
