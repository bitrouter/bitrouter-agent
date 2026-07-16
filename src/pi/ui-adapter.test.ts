import { describe, it, expect } from 'vitest';
import { createPiUI, STATUS_KEY } from './ui-adapter';
import { createTestPi } from './__fixtures__/harness';

describe('createPiUI (T-M1)', () => {
  it('maps disclose/warn/success → notify, step → setStatus, confirm → ctx.ui.confirm', async () => {
    const h = createTestPi({ hasUI: true, confirmResult: true });
    const ui = createPiUI(h.ctx);

    ui.disclose('d');
    ui.warn('w');
    ui.success('s');
    ui.step('st');
    const ok = await ui.confirm('go?');

    expect(ok).toBe(true);
    expect(h.ui.notifications).toEqual([
      { message: 'd', type: 'info' },
      { message: 'w', type: 'warning' },
      { message: 's', type: 'info' },
    ]);
    expect(h.ui.statuses.get(STATUS_KEY)).toBe('st');
    expect(h.ui.confirms).toEqual([{ title: 'BitRouter', message: 'go?' }]);
  });

  it('auto-proceeds confirm when there is no dialog surface (headless)', async () => {
    const h = createTestPi({ hasUI: false });
    const ui = createPiUI(h.ctx);
    const ok = await ui.confirm('go?');
    expect(ok).toBe(true);
    expect(h.ui.confirms).toHaveLength(0); // never touched ctx.ui.confirm
  });

  it('implements every WizardUI method', () => {
    const ui = createPiUI(createTestPi().ctx);
    for (const m of [
      'disclose',
      'step',
      'warn',
      'success',
      'confirm',
    ] as const) {
      expect(typeof ui[m]).toBe('function');
    }
  });
});
