import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { buildRunConfig } from './run-config';
import { widgetLines, startWidgetWatcher, type WidgetWatcher } from './watcher';
import { registerBitrouterTools } from './tools';
import { registerBitrouterCommand } from './command';
import { installBranding } from './branding';

/** `setWidget` key for the live observed-savings line. */
export const WIDGET_KEY = 'bitrouter';

/**
 * BitRouter persistent-chat surface for pi. While the user converses in a normal
 * pi session, a live widget shows observed BitRouter savings, and
 * `optimize` / `estimate` / `audit` are available as tools plus a `/bitrouter`
 * command. This is a thin UI adapter over the existing `programs/` +
 * `telemetry/` — no business logic is reimplemented here.
 *
 * Background resources (the widget poller) are started only in `session_start`
 * and torn down in `session_shutdown`, per pi's extension lifecycle contract.
 */
export default function bitrouterExtension(pi: ExtensionAPI): void {
  let watcher: WidgetWatcher | undefined;

  pi.on('session_start', async (_event, ctx) => {
    // Replace the host's startup banner/footer with BitRouter branding (tui-only).
    installBranding(ctx);

    const cfg = buildRunConfig(ctx.cwd);
    const render = (lines: string[]): void =>
      ctx.ui.setWidget(WIDGET_KEY, lines);
    // Initial paint (awaited so the widget is populated at session start),
    // then poll for refreshes.
    render(await widgetLines(cfg));
    watcher?.stop();
    watcher = startWidgetWatcher(() => widgetLines(cfg), render);
  });

  pi.on('session_shutdown', () => {
    watcher?.stop();
    watcher = undefined;
  });

  registerBitrouterTools(pi);
  registerBitrouterCommand(pi);
}
