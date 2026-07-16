import {
  gatherObserved,
  computeObserved,
  type ObservedEstimate,
} from '../telemetry/index';
import { observedHeadline } from '../programs/run-optimize';
import type { RunConfig } from '../config';

/** Widget line shown when there is no usable observed traffic yet. */
export const COLD_WIDGET_LINE =
  'BitRouter · no metered traffic yet — route your agent through BitRouter';

/** Default poll cadence for the live widget. */
export const POLL_INTERVAL_MS = 15_000;

/**
 * Read-only observed estimate. Reuses `gatherObserved` + `computeObserved` and
 * performs **no writes** (`gatherObserved` reads through a self-cleaning temp
 * copy of the DB). Returns `null` on cold / unreadable / `< minRequests`.
 */
export async function readObservedEstimate(
  cfg: RunConfig,
): Promise<ObservedEstimate | null> {
  const gather = await gatherObserved(cfg.installDir, {
    dbOverride: cfg.dbOverride,
    windowDays: cfg.windowDays,
    minRequests: cfg.minRequests,
  });
  if (gather.tier !== 'observed' || !gather.rollup) return null;
  return computeObserved(gather.rollup, { windowDays: cfg.windowDays });
}

/**
 * The widget content: the observed headline when warm, the cold-start line
 * otherwise. Never throws — telemetry problems must not crash the chat surface.
 */
export async function widgetLines(cfg: RunConfig): Promise<string[]> {
  try {
    const est = await readObservedEstimate(cfg);
    return [est ? observedHeadline(est) : COLD_WIDGET_LINE];
  } catch {
    return [COLD_WIDGET_LINE];
  }
}

export interface WidgetWatcher {
  /** Stop polling and release the timer. Idempotent. */
  stop(): void;
}

/**
 * Poll `load` on an interval and hand each result to `render`. The timer is
 * `unref`'d so it never keeps the process alive, and `stop()` clears it (no
 * leaked handles). The initial paint is the caller's responsibility (the
 * `session_start` handler awaits it) so the widget is populated immediately
 * rather than after a full interval.
 */
export function startWidgetWatcher(
  load: () => Promise<string[]>,
  render: (lines: string[]) => void,
  intervalMs: number = POLL_INTERVAL_MS,
): WidgetWatcher {
  let stopped = false;
  const timer = setInterval(() => {
    void load().then(
      (lines) => {
        if (!stopped) render(lines);
      },
      () => {
        /* swallow — a failed poll must never crash the loop */
      },
    );
  }, intervalMs);
  // Don't hold the event loop open on account of the widget poller.
  if (typeof timer.unref === 'function') timer.unref();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
