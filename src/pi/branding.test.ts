import { describe, it, expect } from 'vitest';
import {
  BRAND,
  bitrouterHeaderLines,
  bitrouterFooterLine,
  installBranding,
} from './branding';
import { createTestPi } from './__fixtures__/harness';

// A no-op colorizer so we assert on plain text.
const plain = (_role: string, text: string): string => text;

describe('branding render helpers', () => {
  it('header lines carry the BitRouter wordmark, not the host banner', () => {
    const lines = bitrouterHeaderLines(plain);
    const joined = lines.join('\n');
    expect(joined).toContain(BRAND);
    expect(joined).not.toMatch(/\bpi\b|π/i);
  });

  it('footer line shows brand + model + context + branch, right-sized', () => {
    const line = bitrouterFooterLine(plain, 80, {
      model: 'claude-opus-4.6',
      contextPct: 42,
      branch: 'main',
    });
    expect(line).toContain(BRAND);
    expect(line).toContain('claude-opus-4.6');
    expect(line).toContain('42% ctx');
    expect(line).toContain('git:main');
  });

  it('footer collapses to brand-only when the width is too narrow', () => {
    const line = bitrouterFooterLine(plain, 8, {
      model: 'some-really-long-model-id',
      contextPct: 99,
      branch: 'feature/very-long-branch-name',
    });
    expect(line).toContain(BRAND);
    expect(line).not.toContain('some-really-long-model-id');
  });
});

describe('installBranding (rebrand Layer 1)', () => {
  it('replaces header and footer in tui mode', () => {
    const h = createTestPi({ mode: 'tui' });
    installBranding(h.ctx);
    expect(typeof h.ui.header).toBe('function');
    expect(typeof h.ui.footer).toBe('function');
  });

  it('is a no-op outside tui mode (print/rpc/json)', () => {
    for (const mode of ['print', 'rpc', 'json'] as const) {
      const h = createTestPi({ mode });
      installBranding(h.ctx);
      expect(h.ui.header).toBeUndefined();
      expect(h.ui.footer).toBeUndefined();
    }
  });

  it('the installed header factory renders BitRouter lines', () => {
    const h = createTestPi({ mode: 'tui' });
    installBranding(h.ctx);
    const factory = h.ui.header as (
      tui: unknown,
      theme: { fg: (r: string, s: string) => string },
    ) => { render: (w: number) => string[] };
    const component = factory({}, { fg: plain });
    expect(component.render(80).join('\n')).toContain(BRAND);
  });
});
