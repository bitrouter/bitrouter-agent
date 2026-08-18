# Plan: public `npx @bitrouter/agent` for the cold-start wizard

Goal-driven implementation spec. Each phase below is a `/goal` run. Every acceptance
criterion (AC) is written so that **the proof lands in the transcript** — the `/goal`
evaluator does not run commands or read files, it only judges what the agent printed.

> **Rule for every phase:** run the stated command, paste its real output, then state
> which AC it satisfies. An AC with no pasted output is not met.

## Scope

A stranger runs `npx @bitrouter/agent` in their repo, having installed BitRouter
themselves (`brew install bitrouter/tap/bitrouter`, `npm i -g bitrouter`, or the curl
installer). They get an audit that is true, advice that matches the BitRouter release
they actually have, and nothing of theirs is modified.

**Self-hosted only.** BitRouter Cloud is out of scope for this version; `--target cloud`
is deleted (decision 2).

**The wizard authors no routing config.** Not `bitrouter.yaml`, not `policy-lock.yaml`,
not `bitrouter.optimized.yaml` (decision 4 — rationale below). Its deliverables are an
audit, a machine-readable analysis, and a command block.

## Decisions (resolved 2026-08-18)

1. **Smithers ships as its own package**, not as optional peer dependencies. It leaves
   this repo's dependency graph and its public API entirely.
2. **`--target cloud` is deleted.** Self-host self-serve is the whole v1 story.
3. **The agent aims to complete ~100% of onboarding**, driving BitRouter's own
   flag-addressable verbs. This requires a companion change in the bitrouter repo — see
   *Companion PR* at the end. That PR is not a dependency of Phases 0–4.
4. **The wizard emits no routing config.**

   *Why:* `bitrouter init` already writes a strict superset of any manifest we'd
   produce, and its own comments point at the next command. With
   `inherit_defaults: true` the interesting content is ~4 lines. Every field we emit is
   a field whose semantics we must track across alpha releases — `policy.writeback` was
   already renamed to `policy.mode`, and a release *silently ignores* `mode` while
   reporting the config valid, so anything we'd emitted would have lied.

   The decisive argument is the lock. Under the v2 format every route carries a
   certificate with `owner`, `eligible_episodes`, `independent_tasks`. A wizard-authored
   cold lock would assert compiler-owned evidence with zero episodes. It would load —
   digests are only format-checked at load — but it would be fabricated provenance
   inside a system whose premise is auditable evidence. The agent must never author one.

   *Consequence:* zero-write becomes true by construction rather than by machinery. The
   `.proposed.` redirect, the sandbox splice, and the config↔lock redirect coupling are
   all deleted rather than built.

## Environment facts (verified 2026-08-18 — re-verify if stale)

| Fact | Value |
| --- | --- |
| Installed router | `bitrouter 1.0.0-alpha.26` (Homebrew) |
| npm `bitrouter` | `1.0.0-alpha.27`, `bin: {bitrouter: run-bitrouter.js}` |
| bitrouter repo HEAD | `1.0.0-alpha.27` + ~100 commits (unreleased v2 lock format) |
| Released lock format | `lockfileVersion: 1`, `key_strategy: workflow_state` |
| pi installed / latest | `0.80.7` / `0.84.2` (`AuthStorage` removed in **0.80.8**, a patch) |
| Local Node | `v22.22.3` — `node:sqlite` works unflagged |
| bitrouter checkout | `/Users/kelsen/Documents/Code/bitrouter` (read-only reference) |

**Target the released surface, not repo main.** The v2 shape (`artifact`,
`certificates`, `agent_trace/v2|…` keys, `policy.mode`, `bitrouter optimize`) is
unreleased. Building against main is how this repo ended up emitting a legacy
Strategy-2 shape while the product moved on. Phase 5 is explicitly gated on a tag.

## Invariants — true at the end of every phase

1. **Zero-write.** The wizard writes only inside `--out-dir`. It never modifies the
   user's source, `bitrouter.yaml`, or `policy-lock.yaml` — and after Phase 1 it has no
   code path that could.
2. **No secret literals.** Any credential appearing in any emitted artifact is a
   `${VAR}` placeholder.
3. **No test is deleted, skipped, or weakened** to make a gate pass. Tests may be
   removed alongside the code they cover — say so explicitly and show the count delta.
4. **`/Users/kelsen/Documents/Code/bitrouter` is never modified.** Read it freely;
   `git -C /Users/kelsen/Documents/Code/bitrouter status --porcelain` stays empty.
5. **`init --offline --yes` keeps working** on `fixtures/sample-agent-app` at every
   phase boundary.

---

## Phase 0 — the package does not run

Four reproduced blockers. None are visible from inside the repo: the pnpm lockfile
hides the dependency break, and both bin problems only appear on install.

### AC-0.1 — one bin
`package.json` declares exactly `"bin": { "bitrouter-agent": "dist/bin.js" }`.
The `bitrouter` key is gone. The branded pi launcher is reachable as
`bitrouter-agent chat` or removed; `dist/pi/launch.js` is not a bin.
**Proof:** `node -p "JSON.stringify(require('./package.json').bin)"`

*Why:* npm's `getBinFromManifest` accepts a package only if all bin values are
identical or one bin matches the unscoped spec segment (`agent`). Two differing bins
and no `agent` key ⇒ `could not determine executable to run`. The `bitrouter` key also
EEXISTs against the real router on global install, and inside every npx run npm
prepends its own bin dir to PATH — shadowing the binary `src/yaml/validate.ts` shells
out to.

### AC-0.2 — npx works on a fresh resolution
`npm pack`, then in a directory with **no lockfile**, `npm install <tgz>`, then
`npx --prefix <dir> bitrouter-agent --version` exits 0 and prints the version.
**Proof:** the full transcript of all three commands.

### AC-0.3 — pi is pinned exactly
`dependencies["@earendil-works/pi-coding-agent"]` is an exact version, no range
operator. An `npm-shrinkwrap.json` ships with the package (npx consumers never see
`pnpm-lock.yaml`).
**Proof:** the dependency line, plus in the AC-0.2 consumer:
`node -p "require('./node_modules/@earendil-works/pi-coding-agent/package.json').version"`
printing that same exact version.

### AC-0.4 — `ModelRuntime` migration, still zero-write
`src/agent/session.ts` uses `ModelRuntime.create(...)` instead of
`ModelRegistry.inMemory(AuthStorage.inMemory())`, `getModels('bitrouter')` instead of
`getAvailable()`, and `modelRuntime:` instead of `modelRegistry:`.

**`ModelRuntime.create()` writes `~/.pi/agent/auth.json` unless passed a credentials
store.** Pass an in-memory one (`read`/`list`/`modify`/`delete` — the fourth method is
`delete`, not `remove`).

A new `src/agent/session.test.ts` constructs a session against a temp
`PI_CODING_AGENT_DIR` and asserts the directory is still empty afterwards. This path is
currently covered by **no** test — `createAnalysisSession` is reached only from
`run-analysis.ts` `runOnline` and `run-optimize.ts`, so neither `init --offline` nor
either e2e mode constructs it.
**Proof:** the new test file, and `pnpm vitest run src/agent/session.test.ts` output.

### AC-0.5 — typecheck, not build
`pnpm typecheck` exits 0. **`pnpm build` does not catch this class of break** — tsup's
dts step exited 0 against the four `AuthStorage` type errors.
**Proof:** `pnpm typecheck; echo "exit=$?"`

### AC-0.6 — publishable
`package.json` has `license: "Apache-2.0"`, `repository` (required for provenance),
`publishConfig: { access: "public", provenance: true }`, and `packageManager`
(without it `pnpm/action-setup@v4` fails with no `version` input). A real `LICENSE`
file exists. `SPEC.md` is dropped from `files` — 31 KB of internal spec, 35% of the
unpacked tarball.
**Proof:** `npm publish --dry-run` output showing **public** access, and
`npm pack --dry-run --json | jq -r '.[0].files[].path'`.

### AC-0.7 — exports map
The package root resolves. Today only `./smithers` does; the root and
`./package.json` both throw `ERR_PACKAGE_PATH_NOT_EXPORTED`. (`./smithers` itself is
removed in Phase 4.)
**Proof:** in the AC-0.2 consumer, `import.meta.resolve('@bitrouter/agent')` and
`…('@bitrouter/agent/package.json')` both succeeding.

### AC-0.8 — gate green
`pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e` all exit 0,
with the test count at or above the 231 + 4 baseline.
**Proof:** the tail of each, including the counts.

---

## Phase CI — the gate that would have caught Phase 0

The repo has no `.github/` at all.

### AC-C.1 — `ci.yml`
A `gate` job (install, lint, typecheck, build, test, test:e2e) on a Node matrix
including 22.22 and 24, `fail-fast: false`.

### AC-C.2 — `pack-smoke`
A job that packs the tarball, installs it in a clean dir with a **fresh resolution
(no lockfile)**, and drives the real npx entry point. This is the only mechanism that
catches dependency drift; it fails today on AC-0.1 through AC-0.3.

### AC-C.3 — `release.yml`
Tag-triggered, with a tag↔`package.json` version gate, `--provenance`
(needs `id-token: write` plus the `repository` field), and prereleases published to
`next` rather than `latest`. Deliberately unlike BitRouter's own job, which pushes
alphas straight to `latest`.

### AC-C.4 — workflows actually parse
**Proof:** each workflow file parsed and printed
(`python3 -c "import yaml,sys; yaml.safe_load(open(sys.argv[1]))"` or `actionlint`),
plus a local dry-run of the pack-smoke steps with output.

---

## Phase 1 — the wizard stops authoring config

This phase is mostly deletion. It gets smaller, not larger, than the version that tried
to emit a manifest.

### AC-1.1 — no routing config is emitted, by any path
Deleted: `buildYaml` (`src/analysis/render.ts`), the `BARE_PROVIDER` regex table, the
`emit_bitrouter_yaml` tool (`src/agent/tools/emit-yaml.ts`), the `emit_optimized_yaml`
tool (`src/agent/tools/emit-policy.ts`), `writeYamlArtifact` and
`writeOptimizedYamlArtifact` (`src/artifacts.ts`), their call sites
(`run-analysis.ts:109`, `run-optimize.ts:197`), the `.proposed.` redirect logic, and
the corresponding prompt sections in `src/agent/prompts.ts`.

Deliverables become **two**: `bitrouter-audit.md` and `.bitrouter/analysis.json`.
`bitrouter-optimizer.md` remains on the observed path.

**Proof:** a run against a fixture that already contains `bitrouter.yaml` and
`policy-lock.yaml`; `find <fixture> -newer <marker>` shows nothing written outside
`--out-dir`, and both pre-existing files have identical sha256 before and after.

### AC-1.2 — the codebase-specific output is a command block
The audit carries copy-pasteable commands with tiers resolved to `provider:model`
(bare ids fail to resolve), and states that step 2 is not idempotent — a rerun errors
`policy 'auto' already exists`.

```
bitrouter init                       # once, if you have no config yet
bitrouter policy init auto --preset auto \
  --strong  <provider:model> \
  --economy <provider:model>
```

**Proof:** the rendered audit section, plus the same commands executed in a scratch
directory showing `config validate` → `"valid": true` and `policy check` binding
`@auto -> auto`.

### AC-1.3 — the `tool_safe_tiers` warning
`bitrouter policy init` writes `tool_use_tier: strong` / `tool_safe_tiers: [strong]`,
and `policy_table_router.rs:160-168` clamps any tool-carrying request whose tier is not
tool-safe up to the floor — exploration trials included. For a coding agent that is
effectively all traffic, **so the stock lock saves nothing and never learns**.

The audit must either instruct adding `- economy` to `tool_safe_tiers` (verified to pass
`policy check` and `config validate`) or state plainly that the economy tier will never
be exercised without it. This is the single most valuable thing the wizard knows.
**Proof:** the rendered audit section.

### AC-1.4 — the validator becomes a diagnostic
With nothing of ours to validate, `src/yaml/validate.ts` changes role: it inspects the
**user's** existing config and reports problems. Two fixes carry over:

- Resolve the binary by path rather than calling `pexec('bitrouter', …)` through PATH.
- Restructure the subcommand ladder into a **conjunction**. Appending `policy check`
  after `config validate` is unreachable today, because a bad lock exits 1 with a
  message that does not match the fall-through regex. Worth doing —
  `config validate` reports only `parsing policy lock <path>` while `policy check`
  gives line and column.

**Proof:** a fixture with a deliberately broken lock producing the line/column error.

### AC-1.5 — `--target cloud` is deleted
Remove the cloud branch from `src/agent/target.ts` (including the
`envMode === 'cloud' ? undefined` key-drop, so `BITROUTER_API_KEY` flows
unconditionally), the `target` option from `src/config.ts` and `src/wizard.ts`,
`src/pi/run-config.ts`, both program call sites, and the affected assertions in
`src/agent/provider.test.ts`. Update `README.md` and `SPEC.md`.

The endpoint is **not** hardcoded. Resolve in order: `BITROUTER_BASE_URL` →
`bitrouter status` (JSON; `running !== true` ⇒ fail fast with "run `bitrouter start`";
rewrite a `0.0.0.0` host to `127.0.0.1`) → `http://127.0.0.1:4356/v1` when the binary is
absent. `/v1/models` is a listing, not a routability guarantee — 8 of 13 listed models
failed on the test machine — so add a one-token preflight against the chosen model and
try the next candidate on failure.

Error text must name real commands: `bitrouter cloud login`, not `bitrouter auth login`,
which does not exist.
**Proof:** all four states run and printed — no binary, binary but stopped, running,
and a model that 404s.

### AC-1.6 — compatibility contract
`package.json` declares `"bitrouter": { "supportedRange": ">=1.0.0-alpha.26 <1.1.0" }`.
The wizard parses `bitrouter --version` and **warns, never fails** — the offline path is
the product. The audit carries a `generated-by` / `targets-bitrouter` /
`detected-bitrouter` header.
**Proof:** the three cases (in range, out of range, binary absent) each run and printed.

---

## Phase 2 — tell the truth about the number

### AC-2.1 — no unearned percentage, cold
`blendedReductionPct` is gone from the cold path, the audit, and `analysis.json`.
It is an unweighted mean, over distinct model-id strings found by a regex, of
`routineShare × (1 − altRate/curRate)`. On a three-model fixture that meant a model id
appearing only in a `__tests__` file became a full-weight row, while `gpt-4o-mini` — the
actual routine workhorse — was dropped from the denominator for being unpriced.
Replace with a spend surface: models, call-sites, list rates in→out, plus an explicit
"uncached list prices; agentic traffic is cache-heavy" caveat.

### AC-2.2 — and no unearned percentage, warm
`routineShare` is removed from **both** paths in the same change. It does not stay in
the cold estimate: `run-optimize.ts:150` passes `routineShareResolver(scan)` into the
observed path, where `observed.ts:127` computes
`spendUsd * routineShare * reductionFactor` against **real metered dollars**, and
`observed.ts:187` extrapolates it to `monthlySavingUsd`. Deleting only the cold headline
leaves `DEFAULT_ROUTINE_SHARE = 0.3` as the sole multiplier on the one number that
prints in `$`.
**Proof:** `grep -rn "routineShare\|ROUTINE_ID\|ROUTINE_CTX\|DEFAULT_ROUTINE_SHARE" src/`
returning nothing outside deliberately removed tests, plus the test-count delta.

### AC-2.3 — prose matches reality
The audit no longer claims anything about a config we emit, because we emit none. It
describes what the recommended commands produce: `routes: {}`, `default_tier: strong`,
and `adequacy.explore_enabled` exploring `economy` — start safe, discover cheap routes
from real traffic, escalate on failure. Where a citable number is wanted, use
BitRouter's own measured result (Terminal-Bench 2.1: −32.8% at −1.1 pp, audited band
28.6–32.8% by cache share) with its caveats, not a synthesized one.

### AC-2.4 — unpriced models are honest
BitRouter's registry is curated by editorial decision, not exhaustive — `gpt-4o-mini`,
`claude-3-5-*`, llama and mistral are absent upstream and always will be, so **fetching
more often does not fix coverage**. Render them as declared-and-routable but
unpriced-by-us, never as a silent 0%.
**Proof:** an audit rendered from a fixture containing `gpt-4o-mini`.

---

## Phase 3 — automation

### AC-3.1 — `pi-bump.yml`
Nightly: bump to latest, run the full gate, open a PR. It must **fail** on a breaking
export change — that failure is the signal, surfaced on a bot branch instead of in a
user's terminal. pi ships ~a release every 2.5 days and removes exported classes in
patch bumps.

### AC-3.2 — `registry-refresh.yml`
Retarget `scripts/sync-registry.ts` from the sibling checkout
(`../bitrouter/registry`, which no npx user has) to
`https://raw.githubusercontent.com/bitrouter/bitrouter/main/dist/registry/{models,providers}.json`.
Nightly, opens a PR when the snapshot moves.

**Trap:** the built `providers.json` includes BitRouter Cloud as a provider. Recomputing
the cheapest-blended rule over live main, the winning provider changes for 28 of 41
shared ids and **22 of 57 resolve to provider id `bitrouter`** (`kind: cloud`). We no
longer emit config, so this can't misdirect traffic — but it would quote Cloud's price
as the user's price in a self-hosted audit, which is still wrong. Filter on `kind` and
`status === 'active'` before picking.
**Proof:** the refreshed snapshot, plus a printed check that no selected provider is
`bitrouter` or of kind `cloud`/`gateway`.

### AC-3.3 — `bitrouter-compat.yml`
Nightly: fetch `dist/schema/bitrouter.config.schema.json`, extract the `$id` version
(`https://bitrouter.dev/schema/v1.0.0-alpha.27/config.schema.json`, auto-bumped by
release-plz), fail if it leaves `supportedRange`.

---

## Phase 4 — split smithers into its own package

### AC-4.1 — smithers leaves this repo's graph entirely
`@smithers-orchestrator/agents` and `@ai-sdk/openai` are removed from `dependencies`
outright — not moved to `peerDependencies`. They are 70% of a 538 MB / 327-package
install and the sole source of native gyp modules in the tree.

Move `src/smithers/**`, `examples/smithers-swe-evo/**`, `test/fixtures/smithers-reward/**`,
and `docs/smithers-reward-optimizer.md` to their own package. Drop the `./smithers`
export and the `dist/smithers.js` tsup entry. The seam is clean: only
`src/smithers/agent.ts` imports the heavy deps, and the supervisor spawns the
`smithers` CLI as a subprocess.

Watch the self-reference — `examples/smithers-swe-evo/workflow.tsx` imports
`@bitrouter/agent/smithers` and resolves it through this package; it moves with the code
and imports the new package name.
**Proof:** clean consumer install showing package count and
`find node_modules -name binding.gyp` empty; the remaining suite green with its
count delta stated.

---

## Phase 5 — gated on a BitRouter release, do not start early

Once the v2 work is **tagged** (not merged — tagged), the wizard gains the one artifact
class it is uniquely qualified to produce. Under v2 the config surface is five files:
`bitrouter.yaml` (mechanical), `policy-lock.yaml` (certificate-bearing),
`bitrouter.optimize.lock.yaml` (resolved identities), `bitrouter.optimize.yaml`
(**intent**), and `bitrouter.eval.md` (**natural-language success contract**).

The last two are where an agent that has read the codebase has an actual informational
advantage — and today `configure_optimization` simply `anyhow::bail!`s without them.

- **`bitrouter.eval.md`** — draft the success contract. No deterministic wizard can
  write it.
- **`bitrouter.optimize.yaml`** — draft the intent, principally the `workflow` command,
  which `resolve_guided_workflow` bails on when discovery is ambiguous.

**Both are draft-for-review, never auto-applied.** The contract is the admission gate:
quality must pass before cost can improve a route. A plausible-but-weak contract admits
a regression that then gets compiled into a signed lock. The audit must state what it
could not verify.

Re-verify the schema before building: `OptimizationIntent` carries a `version` field
with a validator that rejects mismatches, and PR #833 rewrites this area.

---

## Companion PR in the bitrouter repo (decision 3)

For the agent to complete ~100% of onboarding, it needs to drive BitRouter's verbs. That
is mostly already possible — `onboarding.rs` is flag-addressable, `--yes` runs headless,
output is JSON. What blocks it is four `anyhow::bail!`s in `configure_optimization`:

1. multiple workflows discovered (`GuidedWorkflow::Choose`)
2. no workflow discovered (`GuidedWorkflow::Missing`)
3. headless requires `--optimize-success` (the success contract)
4. no Codex/Claude ACP evaluator detected

Every one is a question an agent that just read the repo can answer. **The ask is to
turn those bails into a structured "unresolved inputs" JSON report** so a caller can
answer them and re-invoke, rather than parsing an error string. Smaller than rebuilding
onboarding, and it does not conflict with PR #833.

Also worth a one-line fix in the same PR: `docs/ONBOARDING_SPEC.md:3` still says
"proposed — not yet implemented"; onboarding shipped in alpha.27.

---

## Appendix — running this with `/goal`

One goal per session, run in order. Set `/goal` in **auto mode** so each turn runs
unattended; setting a goal starts a turn immediately, so no separate prompt is needed.
Between phases, `/goal clear` (or start a fresh session).

The evaluator is a small fast model that sees **only the conversation** — it cannot run
commands or read files. That is why every condition below demands pasted output: an AC
whose proof was never printed cannot be judged met.

### Goal 0 — the package runs

```text
/goal Implement Phase 0 and Phase CI of docs/plans/npx-self-serve.md in this repo. Met when every AC-0.x and AC-C.x is satisfied AND you have pasted the real command output proving each, labelled with its AC id. Honor all five Invariants in that file: no test deleted, skipped or weakened (231 unit + 4 e2e is the floor), and `git -C /Users/kelsen/Documents/Code/bitrouter status --porcelain` stays empty. The decisive proof is AC-0.2 — pack the tarball, install it in a scratch dir with NO lockfile, run `npx --prefix <dir> bitrouter-agent --version`, paste all of it. `pnpm build` is not evidence here; `pnpm typecheck` is. If an AC is wrong or impossible, say so with evidence and continue with the rest rather than skipping silently. Stop after 25 turns.
```

### Goal 1 — stop authoring config

```text
/goal Implement Phase 1 of docs/plans/npx-self-serve.md. Met when every AC-1.x is satisfied AND the proof for each is pasted and labelled. This phase is mostly deletion: the wizard must end up with no code path that can write routing config of any kind. The decisive proof is AC-1.1 — run the wizard against a fixture that already contains bitrouter.yaml and policy-lock.yaml, then paste sha256 of both files before and after (identical) and a find showing nothing written outside --out-dir. Also paste the AC-1.2 command block actually executed in a scratch dir with `config validate` and `policy check` output, and all four AC-1.5 endpoint states. State the test-count delta for every test removed alongside deleted code. Do not modify /Users/kelsen/Documents/Code/bitrouter. Stop after 30 turns.
```

### Goal 2 — truthful numbers

```text
/goal Implement Phase 2 of docs/plans/npx-self-serve.md. Met when every AC-2.x is satisfied with pasted proof. The load-bearing one is AC-2.2: routineShare must be removed from the observed path in the same change as the cold path, or the 0.3 default simply becomes the sole multiplier on real metered dollars via run-optimize.ts:150 and observed.ts:127. Prove it with a grep over src/ that returns no routineShare, ROUTINE_ID, ROUTINE_CTX or DEFAULT_ROUTINE_SHARE outside tests you deliberately removed, and state the test-count delta. Also paste a full audit rendered from a fixture containing gpt-4o-mini (AC-2.4) and the audit's routing section (AC-2.3), so the prose can be read against what the recommended commands actually produce. Stop after 20 turns.
```

### Goal 3 — automation

```text
/goal Implement Phase 3 of docs/plans/npx-self-serve.md. Met when every AC-3.x is satisfied with pasted proof. Each workflow file must be shown to parse, and each scheduled job's logic must be exercised locally at least once with real output — a workflow that has never run is not evidence. AC-3.2 is the one that can silently corrupt the audit: after retargeting sync-registry.ts at the raw dist/registry URLs, paste a check proving no selected provider is `bitrouter` or of kind cloud/gateway, plus the snapshot diff. Stop after 20 turns.
```

### Goal 4 — split smithers

```text
/goal Implement Phase 4 of docs/plans/npx-self-serve.md: move smithers out of this package entirely. Met when AC-4.1 is satisfied with pasted proof. @smithers-orchestrator/agents and @ai-sdk/openai must be absent from dependencies AND peerDependencies — removed, not relocated. The ./smithers export and the dist/smithers.js tsup entry are gone. Paste: the new package.json dependency block, a clean consumer install showing the package count, an empty `find node_modules -name binding.gyp`, and the full gate with its test-count delta explained. Note where the moved code now lives and confirm examples/smithers-swe-evo no longer self-references @bitrouter/agent/smithers. Stop after 20 turns.
```

### Notes on writing your own

- Bound every goal with a turn clause. Without one, a goal whose AC is subtly
  unreachable will keep spending.
- Prefer "paste the output of X" over "verify X". The evaluator judges the transcript,
  so an unprinted check is invisible to it.
- If Claude answers the evaluator several turns running without tool use, Claude Code
  stops the loop and hands back control with the goal still set — that usually means an
  AC is unprovable as written, not that the work is done.
