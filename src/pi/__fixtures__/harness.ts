import type {
  ExtensionAPI,
  ExtensionCommandContext,
  SessionShutdownEvent,
  SessionStartEvent,
  ToolDefinition,
  AgentToolResult,
} from '@earendil-works/pi-coding-agent';

/** Everything the fake `ctx.ui` records, for assertions. */
export interface UIRecords {
  widgets: Map<string, string[] | undefined>;
  statuses: Map<string, string | undefined>;
  notifications: { message: string; type: string }[];
  confirms: { title: string; message: string }[];
  /** Last factory passed to setHeader / setFooter (undefined clears). */
  header: unknown;
  footer: unknown;
}

type TestMode = 'tui' | 'rpc' | 'json' | 'print';

interface RegisteredCommandLike {
  description?: string;
  handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
}

export interface TestPi {
  /** The fake ExtensionAPI passed to the extension factory. */
  pi: ExtensionAPI;
  /** The fake context handed to every event handler / tool / command. */
  ctx: ExtensionCommandContext;
  /** Recorded UI side effects. */
  ui: UIRecords;
  cwd: string;
  tools: Map<string, ToolDefinition>;
  commands: Map<string, RegisteredCommandLike>;
  fireSessionStart(reason?: SessionStartEvent['reason']): Promise<void>;
  fireSessionShutdown(reason?: SessionShutdownEvent['reason']): Promise<void>;
  runTool(
    name: string,
    params?: Record<string, unknown>,
  ): Promise<AgentToolResult<unknown>>;
  runCommand(name: string, args?: string): Promise<void>;
}

/**
 * A faithful in-memory {@link ExtensionAPI} + {@link ExtensionCommandContext}.
 *
 * This is the deterministic, network-free way to drive a pi extension through
 * its programmatic surface (registrations + lifecycle events + tool/command
 * invocation). It is preferred over a live `createAgentSession` for the gate
 * because the latter resolves a model/provider (and may require credentials),
 * which the acceptance gate must never depend on.
 */
export function createTestPi(
  opts: {
    cwd?: string;
    hasUI?: boolean;
    confirmResult?: boolean;
    mode?: TestMode;
  } = {},
): TestPi {
  const cwd = opts.cwd ?? process.cwd();
  const hasUI = opts.hasUI ?? true;
  const confirmResult = opts.confirmResult ?? true;
  const mode = opts.mode ?? 'tui';

  const ui: UIRecords = {
    widgets: new Map(),
    statuses: new Map(),
    notifications: [],
    confirms: [],
    header: undefined,
    footer: undefined,
  };

  const uiCtx = {
    notify(message: string, type: 'info' | 'warning' | 'error' = 'info') {
      ui.notifications.push({ message, type });
    },
    setStatus(key: string, text: string | undefined) {
      ui.statuses.set(key, text);
    },
    setWidget(key: string, content: string[] | undefined) {
      ui.widgets.set(key, content);
    },
    setHeader(factory: unknown) {
      ui.header = factory;
    },
    setFooter(factory: unknown) {
      ui.footer = factory;
    },
    async confirm(title: string, message: string) {
      ui.confirms.push({ title, message });
      return confirmResult;
    },
    async select() {
      return undefined;
    },
    async input() {
      return undefined;
    },
  };

  const ctx = {
    ui: uiCtx,
    mode,
    hasUI,
    cwd,
    isIdle: () => true,
    isProjectTrusted: () => true,
    signal: undefined,
    abort: () => {},
    hasPendingMessages: () => false,
    shutdown: () => {},
    getContextUsage: () => undefined,
    compact: () => {},
    getSystemPrompt: () => '',
  } as unknown as ExtensionCommandContext;

  const handlers = new Map<
    string,
    Array<(event: unknown, ctx: ExtensionCommandContext) => unknown>
  >();
  const tools = new Map<string, ToolDefinition>();
  const commands = new Map<string, RegisteredCommandLike>();

  const pi = {
    on(
      event: string,
      handler: (e: unknown, c: ExtensionCommandContext) => unknown,
    ) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    registerTool(tool: ToolDefinition) {
      tools.set(tool.name, tool);
    },
    registerCommand(name: string, options: RegisteredCommandLike) {
      commands.set(name, options);
    },
    registerShortcut() {},
    registerFlag() {},
    getFlag() {
      return undefined;
    },
  } as unknown as ExtensionAPI;

  const fire = async (event: string, payload: unknown): Promise<void> => {
    for (const h of handlers.get(event) ?? []) await h(payload, ctx);
  };

  return {
    pi,
    ctx,
    ui,
    cwd,
    tools,
    commands,
    fireSessionStart: (reason = 'startup') =>
      fire('session_start', { type: 'session_start', reason }),
    fireSessionShutdown: (reason = 'quit') =>
      fire('session_shutdown', { type: 'session_shutdown', reason }),
    runTool(name, params = {}) {
      const t = tools.get(name);
      if (!t) throw new Error(`tool not registered: ${name}`);
      return t.execute('test-call', params as never, undefined, undefined, ctx);
    },
    runCommand(name, args = '') {
      const c = commands.get(name);
      if (!c) throw new Error(`command not registered: ${name}`);
      return c.handler(args, ctx);
    },
  };
}
