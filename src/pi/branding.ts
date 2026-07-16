import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

/** Product name shown across the pi surface in place of the host's branding. */
export const BRAND = 'BitRouter';

/** A theme colorizer: `(role, text) => styled text`. Kept abstract so the
 * render helpers are pure and unit-testable without pi's Theme. */
export type Fg = (role: string, text: string) => string;

/** Startup header lines (replaces the host's `π` banner). Pure. */
export function bitrouterHeaderLines(fg: Fg): string[] {
  return [
    '',
    `  ${fg('accent', `◆ ${BRAND}`)}`,
    `  ${fg('muted', "Route your agent's model traffic — observe savings, tighten policy.")}`,
    `  ${fg('dim', '/bitrouter · or ask me to estimate, audit, or optimize')}`,
    '',
  ];
}

/** Data the footer line renders (all already available via ctx / footerData). */
export interface FooterInfo {
  model: string;
  contextPct: number | null;
  branch: string | null;
}

/** One branded footer line, right-sized to `width`. Pure — widths are computed
 * on the plain (pre-color) strings so no ANSI-aware measuring is needed. */
export function bitrouterFooterLine(
  fg: Fg,
  width: number,
  info: FooterInfo,
): string {
  const left = `▸ ${BRAND}`;
  const right = [
    info.model,
    info.contextPct != null ? `${Math.round(info.contextPct)}% ctx` : null,
    info.branch ? `git:${info.branch}` : null,
  ]
    .filter((s): s is string => Boolean(s))
    .join('  ·  ');
  if (right.length === 0) return fg('accent', left);
  if (left.length + 1 + right.length > width) return fg('accent', left); // too narrow
  const gap = ' '.repeat(Math.max(1, width - left.length - right.length));
  return fg('accent', left) + gap + fg('dim', right);
}

/**
 * Replace the host's startup header and footer with BitRouter-branded ones.
 * Terminal-only (`ctx.mode === "tui"`); a no-op in print / rpc / json modes.
 * Called from `session_start` so it re-applies across new/resume/fork.
 */
export function installBranding(ctx: ExtensionContext): void {
  if (ctx.mode !== 'tui') return;

  ctx.ui.setHeader((_tui, theme) => ({
    render: () =>
      bitrouterHeaderLines((role, text) => theme.fg(role as never, text)),
    invalidate() {},
  }));

  ctx.ui.setFooter((tui, theme, footerData) => {
    const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
    return {
      dispose: unsubscribe,
      invalidate() {},
      render: (width) => [
        bitrouterFooterLine(
          (role, text) => theme.fg(role as never, text),
          width,
          {
            model: ctx.model?.id ?? 'no model',
            contextPct: ctx.getContextUsage()?.percent ?? null,
            branch: footerData.getGitBranch() ?? null,
          },
        ),
      ],
    };
  });
}
