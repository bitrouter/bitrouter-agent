# TUI-SPEC.md — bitrouter-agent persistent-chat TUI (pi-embedded)

> Build spec written to be executed by an autonomous **/loop** (or GOAL) run.
> The loop keeps iterating the protocol in **§8** until the exit gate in **§7**
> is fully green, then stops. It is self-contained: an agent can execute it
> without the conversation that produced it.

---

## 0. How to run this as a loop

Kick off (self-paced, no interval — let the model pace itself):

```
/loop Read TUI-SPEC.md and execute the Iteration Protocol (§8). Keep going until the
      Exit Gate (§7) is fully green, updating TUI-SPEC-STATUS.md each pass. Then stop.
```

**Exit condition (the only thing that stops the loop).** All of the following hold:

1. `pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e` all exit `0`.
2. Every box in the **§7 Acceptance checklist** is checked, each backed by a passing automated test (not by inspection).
3. No `TODO(tui-spec)` markers remain in `src/pi/**` or `TUI-SPEC.md`.

When all three hold, the loop calls stop and prints a DONE summary. Until then it
does not stop on its own.

---

## 1. Goal (definition of done)

Ship the **persistent-chat TUI surface** for bitrouter-agent as a **pi extension +
package**, embedded in the pi coding agent (`@earendil-works/pi-coding-agent`, already
a dependency). The user runs a normal pi chat session with the bitrouter package
loaded; while they converse, a live widget shows observed BitRouter savings, and
`optimize` / `estimate` / `audit` are available as tools, a `/bitrouter` command, and a
bundled skill.

The TUI is **verified end-to-end headlessly** through pi's programmatic/print modes
against fixture data — no human, no live LLM required for the gate (see §6). This
mirrors the v1 approach where a deterministic offline path made acceptance
reproducible.

**Done = §7 all green via §8.** Nothing more, nothing less.

---

## 2. Context & decision (do not re-litigate)

- **Chosen:** persistent chat by **embedding in pi** (extension/package). Rejected:
  Ink (structural flicker), OpenTUI (requires **Bun** via `bun:ffi` — incompatible
  with this tool's Node `npx` distribution), bespoke frontend (rebuilds the whole chat
  host). Embedding inherits the conversation loop, streaming, **session
  persistence/resume/branch/compaction**, scrollback, themes, keybindings, and
  model/provider/auth for free.
- **The wizard stays separate.** `init` / `estimate` / `audit` / `optimize` remain a
  bounded CLI on the existing `WizardUI` seam (`src/ui.ts`). This spec does **not**
  change wizard behavior. The extension is a **second face over the same brain**.
- Docs: pi [extensions](https://pi.dev/docs/latest/extensions),
  [sdk](https://pi.dev/docs/latest/sdk),
  [packages](https://pi.dev/docs/latest/packages),
  [skills](https://pi.dev/docs/latest/skills),
  [sessions](https://pi.dev/docs/latest/sessions),
  [tui](https://pi.dev/docs/latest/tui).

---

## 3. Architecture & file layout

The extension is a **thin UI adapter over existing `programs/` + `telemetry/`** — no
business logic is reimplemented. Everything new lives under `src/pi/`.

```
src/pi/
  extension.ts     default-export ExtensionAPI factory (the whole surface is wired here)
  watcher.ts       poll bitrouter.db → ObservedEstimate → widget line; start/stop
  tools.ts         optimize / estimate / audit pi tools (wrap programs/*)
  command.ts       /bitrouter slash command
  ui-adapter.ts    createPiUI(ctx): WizardUI  — maps WizardUI onto ctx.ui.*
  extension.test.ts
  watcher.test.ts
  tools.test.ts
  e2e.e2e.test.ts  headless drive via pi resource loader / print mode (§6)
skills/
  bitrouter/SKILL.md   bundled skill (copy the existing /bitrouter skill)
package.json           add `pi` manifest key + keywords: ["pi-package"]
tsup.config.ts         add src/pi/extension.ts as a build entry → dist/pi/extension.js
```

### Reuse map (verified present — do not rewrite these)

| Need | Reuse |
| --- | --- |
| Observed savings headline text | `observedHeadline(o)` — `src/programs/run-optimize.ts:90` |
| Read-only observed estimate (no writes) | `gatherObserved(...)` — `src/telemetry/index.ts` + `computeObserved(...)` — `src/telemetry/observed.ts:147` |
| `optimize` behavior | `runOptimize(cfg, ui)` — `src/programs/run-optimize.ts:218` |
| `estimate` / `audit` / full analysis | `runAnalysis(cfg, ui, produce)` — `src/programs/run-analysis.ts:53` |
| Config resolution | `resolveConfig(argv)` — `src/config.ts` |
| Consent/output seam | `WizardUI` — `src/ui.ts` |
| Thresholds | `MIN_REQUESTS`, `DEFAULT_WINDOW_DAYS` — `src/telemetry/index.ts` |

### Extension surface (observable behaviors — these ARE the acceptance criteria)

1. **Live widget, warm.** In a project whose `bitrouter.db` has `≥ MIN_REQUESTS`
   metered requests, `session_start` renders a persistent widget with the observed
   savings headline (`observedHeadline`), refreshed on a poll interval.
2. **Live widget, cold.** With no/empty/unreadable DB, the widget shows a cold-start
   line (e.g. `BitRouter · no metered traffic yet — route your agent through BitRouter`),
   never an error/crash.
3. **Tools.** `optimize`, `estimate`, `audit` registered and callable; each writes the
   same artifacts as the CLI and returns a short text summary + the artifact paths.
4. **Zero-write invariant holds** (inherited): tools never overwrite the user's own
   `bitrouter.yaml`; proposals go to `bitrouter.proposed.yaml` / `bitrouter.optimized.yaml`.
5. **Command.** `/bitrouter` runs optimize and reports via `ctx.ui`.
6. **Skill.** `skills/bitrouter/SKILL.md` is bundled and discoverable by pi.
7. **Clean teardown.** `session_shutdown` stops the poller — no dangling timers/handles.
8. **Node-only.** Runs on Node `>= 22.22.0`. No Bun, no native addons, no OpenTUI, no
   new heavy dependency.

---

## 4. Constraints & invariants (loop must not violate)

- **Node-only distribution.** Do not add Bun, `bun:ffi`, OpenTUI, Ink, React, or any
  native/prebuilt-binary dependency. Pure TS/ESM, built by tsup.
- **Zero-write.** The extension must never modify the user's env, code, or existing
  `bitrouter.yaml`. Only artifacts the CLI already emits, only via the reused programs.
- **Reuse, don't fork.** No business logic in `src/pi/` beyond wiring + formatting.
  If a reused function is write-coupled where you need read-only, **extract** a pure
  function in its home module (e.g. `telemetry/`) rather than duplicating logic.
- **Do not touch the wizard.** No changes to `src/commands/**`, `src/wizard.ts`,
  `bin.ts`, or wizard behavior. Existing tests must stay green unchanged.
- **The gate never depends on network/LLM.** The e2e gate (§6 Tier-A) is deterministic
  against fixtures. Live-LLM e2e (Tier-B) is best-effort and skipped without creds.
- **Secrets.** Reuse `src/secrets.ts` redaction anywhere config/keys could surface.

---

## 5. Milestones (implement in order; each has its own acceptance)

- **T-M0 — Package scaffold.** Add `pi` manifest key to `package.json`
  (`{"pi":{"extensions":["./dist/pi/extension.js"],"skills":["./skills"]}}`) + `keywords:["pi-package"]`;
  add `src/pi/extension.ts` build entry to `tsup.config.ts`; create `skills/bitrouter/`.
  Add `"test:e2e": "vitest run src/pi/**/*.e2e.test.ts"` script.
  *Accept:* `pnpm build` emits `dist/pi/extension.js`; a unit test asserts the `pi`
  manifest shape and that the extension entry file resolves.
- **T-M1 — UI adapter.** `createPiUI(ctx): WizardUI` mapping `disclose/step/warn/success`
  → `ctx.ui.notify` + `setStatus`, and `confirm` → `ctx.ui.confirm`. *Accept:* unit test
  drives each method against a mock `ctx.ui` and asserts calls.
- **T-M2 — Read-only observed reader.** A pure `readObservedEstimate(cfg): Promise<ObservedEstimate | null>`
  reusing `gatherObserved` + `computeObserved`, performing **no writes**. Returns `null`
  on cold/unreadable/`< MIN_REQUESTS`. *Accept:* unit tests with a populated fixture DB
  (returns estimate) and with a missing/empty DB (returns `null`), asserting no files written.
- **T-M3 — Extension core + watcher.** `session_start` → start poll (`watcher.ts`) →
  `ctx.ui.setWidget("bitrouter", [line])` where `line = observedHeadline(est)` when warm,
  cold line when null; `session_shutdown` → `clearInterval`. *Accept:* `extension.test.ts`
  fires `session_start` with a mock `ExtensionAPI` + warm fixture DB and asserts the widget
  content equals `observedHeadline(...)`; a cold fixture asserts the cold line; asserts the
  timer is cleared on `session_shutdown`.
- **T-M4 — Tools.** Register `optimize`/`estimate`/`audit` via `pi.registerTool`, each
  building a `RunConfig`, calling the reused program through `createPiUI(ctx)`, and
  returning `{ content:[text summary], details:{ artifacts } }`. *Accept:* `tools.test.ts`
  invokes each registered tool's `execute` against a fixture project and asserts the
  expected artifacts are produced and the user `bitrouter.yaml` (if present) is untouched.
- **T-M5 — Command + skill.** `/bitrouter` command (runs optimize, reports); copy the
  existing `/bitrouter` skill into `skills/bitrouter/SKILL.md` with valid frontmatter.
  *Accept:* test asserts the command registers and the skill file parses (name/description
  frontmatter present and valid).
- **T-M6 — Headless e2e harness.** `src/pi/e2e.e2e.test.ts` drives the extension through
  pi's resource loader + session manager against a fixture DB (§6 Tier-A), covering
  E2E-1..E2E-4. Optionally E2E-5 (`pi install` smoke) guarded behind pi-CLI availability.
  *Accept:* `pnpm test:e2e` runs and passes Tier-A scenarios.
- **T-M7 — Green gate.** Whole gate (§7) passes; `TUI-SPEC-STATUS.md` shows all boxes
  checked with their backing test names. *Accept:* §7 all green; loop stops.

---

## 6. E2E test plan (headless — this is how a TUI gets "tested e2e" without a human)

A pi TUI is driven headlessly through its **programmatic surface**, not by scraping a
terminal. Use `DefaultResourceLoader({ extensionFactories:[bitrouterExtension] })` +
`createAgentSession(...)` / `SessionManager` (see `src/pi/e2e.e2e.test.ts`). Two tiers:

**Tier-A — deterministic (runs in the gate, no network/LLM):**

- **E2E-1 widget warm.** Load the extension against a populated fixture `bitrouter.db`,
  fire `session_start`, assert `setWidget` content == `observedHeadline(readObservedEstimate(cfg))`.
- **E2E-2 optimize tool.** Invoke the registered `optimize` tool; assert it writes a
  proposal artifact (`bitrouter.optimized.yaml`/`bitrouter.proposed.yaml`), returns the
  observed headline, and does **not** overwrite an existing user `bitrouter.yaml`.
  If the `bitrouter` binary is on PATH, assert `bitrouter config validate` → `valid:true`;
  else assert structural validity via `src/yaml/validate.ts`.
- **E2E-3 skill + command.** Assert the `/bitrouter` command is registered and the
  bundled skill is discoverable/parseable.
- **E2E-4 cold fallback.** With no DB, assert the widget shows the cold line and the
  `estimate`/`audit` tools still produce artifacts (offline path), zero-write intact.

**Tier-B — live LLM (best-effort, skipped without creds; not part of the gate):**

- **E2E-5 full drive.** `runPrintMode` with a real routed model + a prompt that induces
  the agent to call `optimize`; assert a `tool_result` with the expected artifacts.
  Guard with `describe.skipIf(!process.env.BITROUTER_AGENT_MODEL)`.

Fixtures: reuse/extend `fixtures/` (already used by the analyzer). Build the fixture
`bitrouter.db` with a small helper (SQLite via the existing `telemetry/db.ts` reader's
copy-then-read discipline; seed `≥ MIN_REQUESTS` rows).

---

## 7. Acceptance checklist (the exit gate — every box backed by a passing test)

Copy this into `TUI-SPEC-STATUS.md` and check boxes only when the named test passes.

- [ ] `pnpm build` emits `dist/pi/extension.js`; `package.json` has valid `pi` manifest + `pi-package` keyword — *(T-M0 test)*
- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm lint` exits 0 (eslint + prettier)
- [ ] `pnpm test` exits 0 and **all pre-existing tests still pass unchanged**
- [ ] `createPiUI` maps every `WizardUI` method onto `ctx.ui` — *(ui-adapter test)*
- [ ] `readObservedEstimate` is pure (no writes), returns estimate warm / `null` cold — *(watcher/observed test)*
- [ ] Warm widget content == `observedHeadline(...)` — *(E2E-1)*
- [ ] Cold widget shows the cold line, no crash — *(E2E-4)*
- [ ] `optimize`/`estimate`/`audit` tools produce artifacts; user `bitrouter.yaml` untouched — *(E2E-2, tools test)*
- [ ] Proposal yaml validates (`bitrouter config validate` if present, else structural) — *(E2E-2)*
- [ ] `/bitrouter` command registers; bundled skill parses — *(E2E-3)*
- [ ] `session_shutdown` clears the poll timer (no leaked handles) — *(extension test)*
- [ ] `pnpm test:e2e` exits 0 (Tier-A)
- [ ] No Bun / OpenTUI / Ink / React / native-addon dependency added — *(grep check in a test or CI step)*
- [ ] No `TODO(tui-spec)` markers remain

---

## 8. Iteration protocol (what the agent does each loop pass)

1. **Run the gate:** `pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`.
2. **If the Exit Condition (§0) holds** → write the DONE summary to `TUI-SPEC-STATUS.md`
   and **stop the loop**.
3. **Else** pick the **first** unmet milestone in §5 order (or the first failing check in
   §7). Implement the **smallest** slice that moves it, then re-run that milestone's
   focused test before re-running the full gate.
4. **Never** check a §7 box without its backing test passing. **Never** weaken, delete,
   or `skip` a test to make the gate pass. **Never** modify wizard code/tests to force green.
5. **If blocked** (e.g. a pi API mismatch vs these docs — verify against the installed
   `node_modules/@earendil-works/pi-coding-agent` types, which are ground truth over the
   docs): record the blocker + your workaround in `TUI-SPEC-STATUS.md` and proceed to the
   next **independent** milestone rather than stalling.
6. Keep changes **additive** and under `src/pi/`, `skills/`, `package.json`,
   `tsup.config.ts`. Update `TUI-SPEC-STATUS.md` every pass with what changed and the
   current checklist state.

---

## 9. Guardrails

- Prefer extracting a pure function in its home module over duplicating logic in `src/pi/`.
- The docs in §2 describe intent; when an API name/signature disagrees with the installed
  package types, **the installed types win** — adapt and note it.
- Do not commit or push unless separately instructed; the loop works the tree and leaves
  it green. (If the harness auto-commits per pass, keep messages scoped to `feat(tui): …`.)
- If the fixture `bitrouter.db` helper is nontrivial, put it in `src/pi/__fixtures__/` and
  unit-test the helper itself so E2E rests on trusted fixtures.

---

## 10. References

- pi docs: extensions, sdk, packages, skills, sessions, tui (§2 links).
- Installed ground truth: `node_modules/@earendil-works/pi-coding-agent/dist/index.d.ts`
  (`InteractiveMode`, `createAgentSession`, `DefaultResourceLoader`, `SessionManager`,
  `defineTool`, `ExtensionAPI`, `runPrintMode`, `runRpcMode`).
- v1 build spec & conventions: `SPEC.md` (milestone + acceptance-checklist style this
  file follows).
