import path from 'node:path';
import os from 'node:os';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

/**
 * Config directory for a BitRouter-branded session. Honors an explicit
 * `PI_CODING_AGENT_DIR` override, otherwise defaults to `~/.bitrouter/agent` so
 * session state, auth, and settings live under the BitRouter brand rather than
 * the host's `~/.pi`.
 */
export function resolveAgentDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PI_CODING_AGENT_DIR;
  if (override && override.trim()) return override;
  return path.join(os.homedir(), '.bitrouter', 'agent');
}

/**
 * Absolute path to the installed pi CLI entry, derived from the pi package's
 * main export (its "." entry) so we never depend on a restricted deep import.
 */
export function resolvePiCli(resolve: (id: string) => string): string {
  const main = resolve('@earendil-works/pi-coding-agent'); // → …/dist/index.js
  return path.join(path.dirname(main), 'cli.js');
}

/** Extension entry within a `@bitrouter/pi` / `bitrouter-pi-provider` checkout. */
const PROVIDER_EXTENSION_SUBPATH = 'extensions/bitrouter.ts';

/**
 * Candidate sibling-checkout locations of `bitrouter-pi-provider`, relative to
 * the agent package root — covering both a normal checkout (`../`) and a git
 * worktree nested under `.claude/worktrees/<name>/` (`../../../../`).
 */
const SIBLING_CANDIDATES = [
  '../bitrouter-pi-provider',
  '../../../../bitrouter-pi-provider',
];

/**
 * Resolve the `@bitrouter/pi` provider extension so the launcher can load it
 * ahead of the agent's own extension — this is what registers the `bitrouter`
 * model provider + OAuth login so a branded session starts on a working model
 * instead of pi's "no model → /login" prompt.
 *
 * Resolution order: an explicit `BITROUTER_PI_EXTENSION` path → the installed
 * npm package (once published) → a sibling `bitrouter-pi-provider` checkout
 * (dev). Returns `undefined` when none is found, so the launcher degrades to the
 * agent extension alone rather than failing to start.
 *
 * `@bitrouter/pi` is intentionally NOT an npm dependency: it is loaded by path
 * (pi runs its `.ts` via jiti), which keeps `pnpm install` working from any git
 * worktree where a relative `file:` dependency could not resolve.
 */
export function resolveProviderExtension(
  resolve: (id: string) => string,
  packageRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = existsSync,
): string | undefined {
  const override = env.BITROUTER_PI_EXTENSION;
  if (override && override.trim()) return override;
  try {
    return resolve('@bitrouter/pi/extensions/bitrouter');
  } catch {
    // Not installed as a package — fall through to a sibling checkout.
  }
  for (const rel of SIBLING_CANDIDATES) {
    const candidate = path.resolve(
      packageRoot,
      rel,
      PROVIDER_EXTENSION_SUBPATH,
    );
    if (exists(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Built-in tools the branded session excludes to stay a read-only appliance:
 * the model can inspect (read/grep/find/ls) but cannot mutate the user's files
 * or run shell commands. The sanctioned write path is the estimate/audit/
 * optimize tools, which emit their artifacts through their own logic rather than
 * the `write` built-in, so they are unaffected by this denylist. A denylist (vs
 * an allowlist) keeps the launcher decoupled from the extension's tool names —
 * pi's `isAllowedTool` gates extension tools too, so an allowlist would have to
 * re-list estimate/audit/optimize here.
 */
export const APPLIANCE_EXCLUDED_TOOLS = ['edit', 'write', 'bash'];

/**
 * Compose the pi CLI argv: load the provider extension (when resolvable) *before*
 * the agent extension, so the model provider is registered before the branded
 * footer first renders `ctx.model`, then apply the appliance lock — a BitRouter
 * product identity (`--system-prompt`), the read-only tool denylist, and the
 * skill lock (`--no-skills` + the default `--skill` allowlist). These are
 * launcher/product concerns, so a guest install of the extension into a general
 * pi never inherits them. All user args are forwarded verbatim after, so a
 * user's own `--skill <path|name>` accumulates onto the allowlist (pi's
 * `--skill` is additive and survives `--no-skills`) and a power user can still
 * override.
 */
export function buildPiArgs(
  piCli: string,
  agentExtension: string,
  providerExtension: string | undefined,
  forwardArgs: string[],
  opts: { systemPrompt?: string; skillArgs?: string[] } = {},
): string[] {
  const extensionArgs = providerExtension
    ? ['-e', providerExtension, '-e', agentExtension]
    : ['-e', agentExtension];
  const applianceArgs = [
    ...(opts.systemPrompt ? ['--system-prompt', opts.systemPrompt] : []),
    '--exclude-tools',
    APPLIANCE_EXCLUDED_TOOLS.join(','),
    ...(opts.skillArgs ?? []),
  ];
  return [piCli, ...extensionArgs, ...applianceArgs, ...forwardArgs];
}

/** Directory (relative to a package root) that holds `<skill>/SKILL.md` dirs. */
const PACKAGED_SKILLS_DIRNAME = 'skills';
/**
 * A skill auto-loads by default when its declared `name` is in the BitRouter
 * family: exactly `bitrouter`, or a `bitrouter-*` member (e.g. `bitrouter-pi`).
 * This is a name rule, not a path/dirname rule — the provider skill lives in a
 * `bitrouter/` dir but declares `name: bitrouter-pi`, and only the name is
 * authoritative (and it's what pi keys collisions on).
 */
const BRANDED_SKILL_PREFIX = 'bitrouter';

export function isBrandedSkillName(name: string): boolean {
  return (
    name === BRANDED_SKILL_PREFIX || name.startsWith(`${BRANDED_SKILL_PREFIX}-`)
  );
}

/**
 * Read a skill's declared `name` from its SKILL.md front-matter. Returns
 * undefined when there is no `name:` field. Kept deliberately small — we only
 * need the one scalar field, not a full YAML parse.
 */
export function readSkillName(skillMd: string): string | undefined {
  const fenced = skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const frontMatter = fenced ? fenced[1] : skillMd;
  const match = frontMatter.match(/^name:[ \t]*(.+?)[ \t]*$/m);
  if (!match) return undefined;
  return match[1].replace(/^["']|["']$/g, '').trim() || undefined;
}

/** Filesystem surface used by skill discovery — injectable for tests. */
export interface SkillFs {
  exists(p: string): boolean;
  /** Immediate sub-directory names of `p`; `[]` when `p` is missing/not a dir. */
  readDir(p: string): string[];
  readFile(p: string): string | undefined;
}

export const nodeSkillFs: SkillFs = {
  exists: existsSync,
  readDir: (p) => {
    try {
      return readdirSync(p, { withFileTypes: true })
        .filter((d) => d.isDirectory() || d.isSymbolicLink())
        .map((d) => d.name);
    } catch {
      return [];
    }
  },
  readFile: safeReadFile,
};

/**
 * The skill roots scanned for the default set and searched for a bare
 * `--skill <name>`, in priority order: this package's bundled skills first (so a
 * BitRouter skill always resolves to ours), then the provider package's skills,
 * then the cross-tool `~/.agents/skills`, then each `.agents/skills` walking up
 * from the cwd — mirroring where pi itself auto-discovers skills.
 */
export function skillRoots(
  packageRoot: string,
  providerExtension: string | undefined,
  cwd: string,
  home: string,
): string[] {
  const roots = [path.join(packageRoot, PACKAGED_SKILLS_DIRNAME)];
  if (providerExtension) {
    // `<providerRoot>/extensions/<file>` → `<providerRoot>/skills`.
    roots.push(
      path.resolve(
        path.dirname(providerExtension),
        '..',
        PACKAGED_SKILLS_DIRNAME,
      ),
    );
  }
  roots.push(path.join(home, '.agents', 'skills'));
  let dir = path.resolve(cwd);
  for (;;) {
    roots.push(path.join(dir, '.agents', 'skills'));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dedupe(roots);
}

/**
 * Discover the default skill set: every skill under {@link skillRoots} whose
 * declared name is in the BitRouter family ({@link isBrandedSkillName}),
 * de-duplicated by name so the first root wins (bundled beats a stray
 * `~/.agents/skills/bitrouter` copy). This is what makes the default
 * self-maintaining — a future `bitrouter-cloud` skill auto-loads with no
 * launcher change, and distinct names like `bitrouter` + `bitrouter-pi` both
 * load without colliding.
 */
export function discoverBrandedSkillDirs(
  roots: string[],
  fs: SkillFs = nodeSkillFs,
): string[] {
  const byName = new Map<string, string>();
  for (const root of roots) {
    for (const entry of fs.readDir(root)) {
      const dir = path.join(root, entry);
      const skillMd = fs.readFile(path.join(dir, 'SKILL.md'));
      if (!skillMd) continue;
      const name = readSkillName(skillMd);
      if (!name || !isBrandedSkillName(name) || byName.has(name)) continue;
      byName.set(name, dir);
    }
  }
  return [...byName.values()];
}

/**
 * Persistent user opt-in: extra skills the branded session should always load,
 * read from a `bitrouter.skills` array in the branded `settings.json`. We use a
 * namespaced key (not the top-level `skills`, which pi reads as auto-discovery
 * *override patterns*); pi preserves unknown keys on write, so this survives.
 * Each entry is a bare name or a path, resolved the same way as a CLI `--skill`.
 */
export function readPersistentSkills(
  agentDir: string,
  readFile: (p: string) => string | undefined = safeReadFile,
): string[] {
  const raw = readFile(path.join(agentDir, 'settings.json'));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { bitrouter?: { skills?: unknown } };
    const skills = parsed.bitrouter?.skills;
    if (!Array.isArray(skills)) return [];
    return skills.filter(
      (s): s is string => typeof s === 'string' && s.trim().length > 0,
    );
  } catch {
    return [];
  }
}

function safeReadFile(p: string): string | undefined {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return undefined;
  }
}

/** Context for turning a skill token (bare name or path) into a concrete path. */
export interface SkillResolveContext {
  packageRoot: string;
  providerExtension?: string;
  cwd: string;
  home: string;
  exists?: (p: string) => boolean;
}

/**
 * Resolve a single skill token to a path pi can load. A path-like token
 * (absolute, `~/…`, `./…`, or containing a separator) is expanded/absolutized; a
 * bare name is matched against {@link skillRoots}. An unresolved bare name is
 * returned unchanged so pi surfaces a "skill path does not exist" warning rather
 * than the launcher swallowing the typo.
 */
export function resolveSkillToken(
  token: string,
  ctx: SkillResolveContext,
): string {
  const exists = ctx.exists ?? existsSync;
  const t = token.trim();
  const expanded = t.startsWith('~/') ? path.join(ctx.home, t.slice(2)) : t;
  const looksLikePath =
    path.isAbsolute(expanded) ||
    expanded.startsWith('.') ||
    expanded.includes('/');
  if (looksLikePath) {
    return path.isAbsolute(expanded)
      ? expanded
      : path.resolve(ctx.cwd, expanded);
  }
  const roots = skillRoots(
    ctx.packageRoot,
    ctx.providerExtension,
    ctx.cwd,
    ctx.home,
  );
  for (const root of roots) {
    const candidate = path.join(root, expanded);
    if (exists(candidate)) return candidate;
  }
  return expanded;
}

/**
 * Turn resolved skill directories into the `--no-skills --skill … --skill …`
 * argument run that disables auto-discovery and allowlists exactly these,
 * de-duplicated by resolved path.
 */
export function buildSkillLockArgs(dirs: string[]): string[] {
  const uniq = dedupe(dirs.map((d) => path.resolve(d)));
  return ['--no-skills', ...uniq.flatMap((d) => ['--skill', d])];
}

/**
 * Rewrite the user's forwarded args so a bare `--skill <name>` resolves to a
 * concrete path (the bare-name nicety). Non-skill args pass through untouched.
 */
export function rewriteForwardedSkillArgs(
  forwardArgs: string[],
  resolve: (token: string) => string,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < forwardArgs.length; i++) {
    const arg = forwardArgs[i];
    if (arg === '--skill' && i + 1 < forwardArgs.length) {
      out.push(arg, resolve(forwardArgs[++i]));
    } else {
      out.push(arg);
    }
  }
  return out;
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

/** Everything the `bitrouter` launcher needs to assemble the final pi argv. */
export interface LaunchArgsInput {
  piCli: string;
  agentExtension: string;
  providerExtension?: string;
  packageRoot: string;
  agentDir: string;
  forwardArgs: string[];
  systemPrompt?: string;
  cwd?: string;
  home?: string;
  fs?: SkillFs;
}

/**
 * Assemble the full pi argv for a branded launch: the appliance lock (identity,
 * read-only tools, skill allowlist) plus the user's forwarded args with bare
 * `--skill` names resolved. The default skill set is every BitRouter-family
 * skill discovered under {@link skillRoots} (bundled `bitrouter`, the provider's
 * `bitrouter-pi`, and any other `bitrouter-*`), extended by any `bitrouter.skills`
 * entries persisted in the branded `settings.json`. Fully injectable for tests.
 */
export function buildLaunchArgs(input: LaunchArgsInput): string[] {
  const cwd = input.cwd ?? process.cwd();
  const home = input.home ?? os.homedir();
  const fs = input.fs ?? nodeSkillFs;
  const ctx: SkillResolveContext = {
    packageRoot: input.packageRoot,
    providerExtension: input.providerExtension,
    cwd,
    home,
    exists: fs.exists,
  };

  const roots = skillRoots(
    input.packageRoot,
    input.providerExtension,
    cwd,
    home,
  );
  const defaults = discoverBrandedSkillDirs(roots, fs);
  const persistent = readPersistentSkills(input.agentDir, fs.readFile).map(
    (token) => resolveSkillToken(token, ctx),
  );
  const skillArgs = buildSkillLockArgs([...defaults, ...persistent]);

  const forwardArgs = rewriteForwardedSkillArgs(input.forwardArgs, (token) =>
    resolveSkillToken(token, ctx),
  );

  return buildPiArgs(
    input.piCli,
    input.agentExtension,
    input.providerExtension,
    forwardArgs,
    { systemPrompt: input.systemPrompt, skillArgs },
  );
}
