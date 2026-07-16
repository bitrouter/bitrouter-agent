# TUI-SPEC-STATUS.md — build status

> Tracks progress against `TUI-SPEC.md`. Updated each iteration pass.
> **Status: DONE — exit gate fully green.**

## Exit condition (§0)

1. `pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e` → **exit 0** ✅
2. Every §7 acceptance box checked, each backed by a passing automated test ✅
3. No actionable `TODO(...)` spec markers remain in `src/pi/**` or the spec doc ✅
   (the two occurrences in the spec are the rule's own backtick-wrapped
   self-description, not leftover work — the guard test strips inline-code spans.)

Last gate run: **build ✓ · typecheck ✓ · lint ✓ · test ✓ (110 passed) · test:e2e ✓ (4 passed)**.
Pre-existing suites (82 tests) pass unchanged; no wizard code or tests were touched.

## §7 Acceptance checklist

- [x] `pnpm build` emits `dist/pi/extension.js`; `package.json` has a valid `pi` manifest + `pi-package` keyword — `src/pi/scaffold.test.ts` (+ build step)
- [x] `pnpm typecheck` exits 0 — gate
- [x] `pnpm lint` exits 0 (eslint + prettier) — gate
- [x] `pnpm test` exits 0 and **all pre-existing tests still pass unchanged** — gate (110 passed)
- [x] `createPiUI` maps every `WizardUI` method onto `ctx.ui` — `src/pi/ui-adapter.test.ts`
- [x] `readObservedEstimate` is pure (no writes), returns estimate warm / `null` cold — `src/pi/watcher.test.ts`
- [x] Warm widget content == `observedHeadline(...)` — `src/pi/e2e.e2e.test.ts` (E2E-1) + `src/pi/extension.test.ts`
- [x] Cold widget shows the cold line, no crash — `src/pi/e2e.e2e.test.ts` (E2E-4) + `src/pi/extension.test.ts`
- [x] `optimize`/`estimate`/`audit` tools produce artifacts; user `bitrouter.yaml` untouched — `src/pi/e2e.e2e.test.ts` (E2E-2) + `src/pi/tools.test.ts`
- [x] Proposal yaml validates (`bitrouter config validate` if present, else structural) — `src/pi/e2e.e2e.test.ts` (E2E-2, `validateBitrouterYaml`)
- [x] `/bitrouter` command registers; bundled skill parses — `src/pi/e2e.e2e.test.ts` (E2E-3) + `src/pi/command.test.ts` + `src/pi/skill.test.ts`
- [x] `session_shutdown` clears the poll timer (no leaked handles) — `src/pi/extension.test.ts`
- [x] `pnpm test:e2e` exits 0 (Tier-A) — gate
- [x] No Bun / OpenTUI / Ink / React / native-addon dependency added — `src/pi/deps-guard.test.ts`
- [x] No leftover spec work-markers remain — `src/pi/deps-guard.test.ts`

## §5 Milestones

- [x] **T-M0 — Package scaffold.** `pi` manifest (`extensions`/`skills`) + `pi-package` keyword in `package.json`; `test:e2e` script; tsup object-entry → `dist/pi/extension.js`; `skills/bitrouter/`. — `scaffold.test.ts`
- [x] **T-M1 — UI adapter.** `createPiUI(ctx): WizardUI` → `notify`/`setStatus`/`confirm`. — `ui-adapter.test.ts`
- [x] **T-M2 — Read-only observed reader.** `readObservedEstimate(cfg)` reusing `gatherObserved` + `computeObserved`, no writes. — `watcher.test.ts`
- [x] **T-M3 — Extension core + watcher.** `session_start` → paint widget + poll; `session_shutdown` → clear timer. — `extension.test.ts`, `watcher.test.ts`
- [x] **T-M4 — Tools.** `optimize`/`estimate`/`audit` via `defineTool`, wrapping the reused programs. — `tools.test.ts`
- [x] **T-M5 — Command + skill.** `/bitrouter` command; bundled `skills/bitrouter/SKILL.md`. — `command.test.ts`, `skill.test.ts`
- [x] **T-M6 — Headless e2e harness.** `e2e.e2e.test.ts` drives the whole extension (Tier-A E2E-1..E2E-4) via an in-memory `ExtensionAPI` harness. — `e2e.e2e.test.ts`
- [x] **T-M7 — Green gate.** Whole gate passes; this file reflects it.

## File inventory (all additive, under allowed paths)

```
src/pi/
  extension.ts          default-export factory: widget lifecycle + tool/command wiring
  run-config.ts         buildRunConfig(cwd, overrides) — yargs-free RunConfig (offline, yes)
  ui-adapter.ts         createPiUI(ctx): WizardUI
  watcher.ts            readObservedEstimate / widgetLines / startWidgetWatcher (+ COLD line)
  tools.ts              registerBitrouterTools — optimize/estimate/audit (defineTool)
  command.ts            registerBitrouterCommand — /bitrouter
  __fixtures__/
    harness.ts          in-memory ExtensionAPI + ExtensionCommandContext test harness
    seed-db.ts          seedFixtureDb — daemon-schema requests DB with recent rows
    seed-db.test.ts     trusts the fixture (gatherObserved → observed)
  scaffold.test.ts  ui-adapter.test.ts  watcher.test.ts  extension.test.ts
  tools.test.ts  command.test.ts  skill.test.ts  deps-guard.test.ts  e2e.e2e.test.ts
skills/bitrouter/SKILL.md   bundled skill (name/description frontmatter)
package.json                + pi manifest, pi-package keyword, test:e2e script, skills in files
tsup.config.ts              object entry → dist/bin.js + dist/pi/extension.js
```

## Deviations & workarounds (per §8.5 — installed types/tooling win over the docs)

1. **E2E harness is an in-memory `ExtensionAPI`, not live `createAgentSession`.**
   `createAgentSession` resolves a model/provider (default: "from settings, else
   first available") and can require credentials — which the gate must never
   depend on (§4). A faithful in-memory harness (`__fixtures__/harness.ts`) drives
   the extension through the same programmatic surface (registrations, lifecycle
   events, tool/command invocation) deterministically and offline. This IS the
   documented "drive through pi's programmatic surface" (§6), just without the
   creds-coupled session bootstrap.

2. **`test:e2e` uses a substring filter, not the doc's glob.** vitest 2.1.x treats
   positional args as **substring path filters**, not globs, so
   `vitest run src/pi/**/*.e2e.test.ts` matched **zero** files. Switched to
   `vitest run .e2e.test.ts`, which selects exactly the `*.e2e.test.ts` suite
   (the e2e naming convention) and nothing else.

3. **Tier-B (E2E-5, live-LLM real drive) intentionally not implemented.** §6 marks
   it best-effort / skipped-without-creds and explicitly **not part of the gate**;
   §7 has no box for it. Deferred to keep the gate deterministic and network-free.

## Notes

- Node here is v24.7.0, so `node:sqlite` is available and the warm/observed path
  runs for real in the gate. Every sqlite-dependent test also degrades gracefully
  (asserts the cold branch) when `node:sqlite` is absent, mirroring the existing
  telemetry test discipline — so the suite stays green on Node < 24 too.
- Tools/command/widget default to **offline** (no LLM egress) and **yes** (the
  invocation is the consent); they never overwrite the user's `bitrouter.yaml`.

## Post-spec: rebrand (no-fork, Layers 1 + 2)

Beyond the spec, a BitRouter rebrand of the pi surface was added (no fork of the
MIT-licensed host):

- **Layer 1 — in-session branding** (`src/pi/branding.ts`): `installBranding(ctx)`
  replaces the host's `π` startup header and the footer with BitRouter-branded
  ones via `ctx.ui.setHeader` / `setFooter` (tui-only; no-op in print/rpc/json).
  Wired into `session_start`. Backed by `src/pi/branding.test.ts`.
- **Layer 2 — branded launcher** (`src/pi/launch.ts` + `launch-lib.ts`): a
  `bitrouter` bin that boots pi with the extension preloaded and config relocated
  to `~/.bitrouter/agent` (`PI_CODING_AGENT_DIR`). Built to `dist/pi/launch.js`.
  Backed by `src/pi/launch.test.ts` and an end-to-end launcher smoke test.
- No new dependencies (widths computed on plain strings — no `pi-tui` import).
  pi CLI resolved via `import.meta.resolve` (pi exposes only an ESM export
  condition). Gate remains green: 119 tests + 4 e2e, all exit 0.
- **Not removed without a fork:** the `pi` command name if invoked directly, the
  baked `APP_NAME`/`π` title, and internal `PI_*` env var names — those live in
  pi's own `package.json` (`piConfig`).
