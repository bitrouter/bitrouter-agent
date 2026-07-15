import { createInterface } from 'node:readline/promises';

/**
 * Minimal terminal UI seam. v1 ships a line-based console implementation; a
 * richer Ink TUI can implement the same interface later. All chatter goes to
 * stderr so stdout stays clean for the artifact list.
 */
export interface WizardUI {
  disclose(msg: string): void;
  step(msg: string): void;
  warn(msg: string): void;
  success(msg: string): void;
  /** Consent prompt. Returns true to proceed. */
  confirm(question: string): Promise<boolean>;
}

export interface UIOptions {
  yes: boolean;
  interactive: boolean;
}

export function createConsoleUI(opts: UIOptions): WizardUI {
  const w = (s: string): void => {
    process.stderr.write(s + '\n');
  };
  return {
    disclose: (m) => w(`\n${m}`),
    step: (m) => w(`• ${m}`),
    warn: (m) => w(`! ${m}`),
    success: (m) => w(`✓ ${m}`),
    async confirm(question) {
      if (opts.yes) {
        w(`${question}(--yes) proceeding.`);
        return true;
      }
      if (!opts.interactive) {
        w(`${question}[non-interactive without --yes → declining]`);
        return false;
      }
      const rl = createInterface({
        input: process.stdin,
        output: process.stderr,
      });
      try {
        const ans = (await rl.question(question)).trim();
        return /^y(es)?$/i.test(ans);
      } finally {
        rl.close();
      }
    },
  };
}
