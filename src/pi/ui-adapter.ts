import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { WizardUI } from '../ui';

/** Footer status key used for transient `step()` progress. */
export const STATUS_KEY = 'bitrouter';

/**
 * Map the wizard's {@link WizardUI} seam onto a pi {@link ExtensionContext}:
 *
 *  - `disclose` / `warn` / `success` → `ctx.ui.notify` (info | warning | info)
 *  - `step`                          → `ctx.ui.setStatus` (transient footer)
 *  - `confirm`                       → `ctx.ui.confirm` (auto-proceed headless)
 *
 * This is a pure UI adapter — no business logic. It lets the reused `programs/*`
 * drive the pi chat surface exactly as they drive the CLI console.
 */
export function createPiUI(ctx: ExtensionContext): WizardUI {
  return {
    disclose(msg) {
      ctx.ui.notify(msg, 'info');
    },
    step(msg) {
      ctx.ui.setStatus(STATUS_KEY, msg);
    },
    warn(msg) {
      ctx.ui.notify(msg, 'warning');
    },
    success(msg) {
      ctx.ui.notify(msg, 'info');
    },
    async confirm(question) {
      // No dialog surface (print / JSON mode): the invocation is the consent.
      if (!ctx.hasUI) return true;
      return ctx.ui.confirm('BitRouter', question);
    },
  };
}
