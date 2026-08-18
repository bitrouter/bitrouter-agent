import { describe, it, expect } from 'vitest';
import {
  resolveTiers,
  commandBlock,
  providerPrereqs,
  providerOf,
  toTierRef,
  STOCK_PROVIDERS,
} from './tiers';
import { cheapestOpenAlternative } from '../pricing/index';

describe('tier resolution', () => {
  it('always carries a provider — a bare id does not resolve at routing time', () => {
    const t = resolveTiers({ models: [] });
    for (const ref of [t.strong, t.economy]) {
      expect(ref).toMatch(/^[a-z0-9_-]+:.+/i);
      expect(providerOf(ref)).not.toBe('');
    }
  });

  it('maps the registry provider id onto the one `bitrouter init` declares', () => {
    expect(toTierRef('google-ai/gemini-3.6-flash')).toBe(
      'google:gemini-3.6-flash',
    );
  });

  it('the fallback economy tier is the model the audit prose names', () => {
    // The prose calls cheapestOpenAlternative() "a candidate --economy tier";
    // the command block must not name a different model.
    const alt = cheapestOpenAlternative();
    expect(resolveTiers({ models: [] }).economy).toBe(
      toTierRef(alt!.id, alt!.entry),
    );
  });

  it('flags any tier provider a stock `bitrouter init` config does not declare', () => {
    const t = resolveTiers({ models: [] });
    const prereqs = providerPrereqs(t);
    // Every flagged provider is genuinely non-stock…
    for (const p of prereqs)
      expect(STOCK_PROVIDERS.has(p.provider)).toBe(false);
    // …and every non-stock provider in the block IS flagged. This is the whole
    // point: `policy init` accepts an undeclared provider, `config validate`
    // and `policy check` both pass, and the tier still never routes.
    const used = [t.strong, t.economy].map(providerOf);
    for (const provider of used) {
      if (STOCK_PROVIDERS.has(provider)) continue;
      expect(prereqs.map((p) => p.provider)).toContain(provider);
    }
  });

  it('emits both tiers into the command block', () => {
    const t = resolveTiers({ models: [] });
    const block = commandBlock(t);
    expect(block).toContain(`--strong  ${t.strong}`);
    expect(block).toContain(`--economy ${t.economy}`);
    expect(block).toContain('bitrouter policy init auto --preset auto');
  });
});
