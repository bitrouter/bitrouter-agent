# Real Smithers SWE-EVO policy optimization

Status: approved for implementation on 2026-07-23.

## Objective

Build and run a real end-to-end experiment in which `bitrouter-agent` supervises
BitRouter's evolutionary/contextual-bandit policy router against an expensive,
objectively scored Smithers workflow. The experiment must:

1. route the strong tier to the host's ChatGPT/Codex subscription using
   `openai-codex:gpt-5.6-sol`;
2. route the economy tier through BitRouter Cloud using
   `bitrouter:moonshotai/kimi-k2.7-code`;
3. use terminal hidden-test reward from Smithers SWE-EVO, not model judgment;
4. let terminal reward qualify or reject an exact economy-route trial;
5. freeze the learned route into deterministic YAML;
6. measure quality, normalized cost per success, actual cloud debit, tokens,
   retries, and offload share on a paired holdout.

This is policy optimization, not model-weight training, PPO, or gradient-based
RL. A failed economy trial is retained as negative evidence. The optimizer must
never force an economy lock merely to produce a favorable result.

## Pinned sources

The experiment manifest pins and hashes all inputs. The initial source commits
are:

- BitRouter policy-router worktree: `efde9335dceb41a119a72ceee14933a57194b9f3`,
  based on the policy-router work merged by PR #717;
- bitrouter-agent supervisor: `c20cb8b5ffa41614c5800f0357e1ef6e7a48725e`;
- Smithers: `43df9edd4f44c5fc5442bf91f53ddb83ce8c3002`.

The Smithers checkout currently contains unrelated user changes. The
implementation must not modify it. The adapter will live in bitrouter-agent and
import the pinned Smithers SWE-EVO harness and prompts by explicit path. The
manifest records SHA-256 digests for every imported workflow, harness, prompt,
case, dataset row, gold patch, registry entry, policy file, and Docker image.

## Architecture

```mermaid
flowchart LR
  S["Smithers SWE-EVO coding workflow"] --> D["isolated BitRouter daemon"]
  D --> G["openai-codex:gpt-5.6-sol\nstrong"]
  D --> K["bitrouter:moonshotai/kimi-k2.7-code\neconomy"]
  S --> H["official hidden Docker grader"]
  H --> R["terminal resolved reward"]
  D --> E["trace + decision + usage evidence"]
  R --> A["bitrouter-agent strict evidence join"]
  E --> A
  A --> L["adequacy learner for one exact request key"]
  L --> Y["deterministic frozen YAML"]
  Y --> V["paired holdout"]
```

The supervisor owns one private experiment directory and three isolated phases:
baseline, training, and holdout. Each phase gets a distinct BitRouter config,
database, listen port, control socket, Smithers database, run labels, and
artifact directory. Source configs, source policy locks, the host BitRouter
config, and active databases remain read-only.

## Providers and model identity

The experiment-specific BitRouter config explicitly enables both providers.
This is required because the host's minimal `~/.bitrouter/bitrouter.yaml`
overrides zero-config discovery.

```yaml
inherit_defaults: true
providers:
  openai-codex: {}
  bitrouter: {}
```

The local OAuth credential store already contains `openai-codex/default`, and
BitRouter Cloud OAuth is logged in. No secret is copied into the experiment
artifacts. The daemon loads credentials through the normal BitRouter credential
appliers.

The manifest and every report distinguish:

- requested logical model/preset;
- selected tier;
- selected provider and canonical model;
- resolved upstream model identifier;
- protocol;
- provider-reported usage origin;
- registry/pricing version;
- billing class, charge status, and settlement receipt when one exists.

Any unexpected provider, model substitution, or missing usage fails the phase
closed. Economy usage also requires an authoritative request-scoped cloud
charge. The subscription-backed strong route instead requires complete
provider-reported token usage plus the pinned normalization table; it is not
required to invent an upstream receipt that does not exist.

## Cost semantics

The primary KPI is **normalized cost per successful workflow**. This is a
counterfactual API-equivalent metric because the strong provider is a flat-rate
ChatGPT/Codex subscription and has no per-token invoice.

- Strong usage is normalized with the pinned public/API-equivalent
  `gpt-5.6-sol` rates: $5/M uncached input or cache write, $0.50/M cache read,
  and $30/M output.
- Economy usage uses BitRouter Cloud's pinned registry rate and authoritative
  settlement. At design time the registry advertises $0.7125/M uncached input,
  $0.1425/M cache read, and $3/M output for Kimi K2.7 Code; the run manifest's
  registry digest is authoritative.
- The report separately records actual BitRouter Cloud wallet debit. It never
  presents normalized savings as a reduction in the user's Codex subscription
  cash payment.

For a phase `p`:

```text
normalized_cost_per_success(p) = normalized_total_cost(p) / passed_cases(p)
normalized_savings = 1 - holdout_cost_per_success / baseline_cost_per_success
actual_cloud_debit = sum(authoritative charges for experiment request ids)
```

The before/after wallet balance delta is a coverage check, not the source of
truth: unrelated concurrent account traffic could otherwise be attributed to
this experiment. A wallet delta below request-scoped settlement fails closed. A
larger wallet delta is surfaced as unattributed concurrent account traffic but
does not inflate the experiment's debit or make an internally exact set of
request-scoped receipts inconclusive.

If a phase has zero successful cases, cost per success is undefined and the
candidate is inconclusive/rejected rather than reported as an infinite saving.

## Smithers workflow and terminal reward

The workload is the official Smithers `examples/swe-evo` DVC subset. It evolves
a real Python project across release transitions, uses long coding-agent tool
loops, and scores the candidate patch in the task's official Docker image.

The BitRouter adapter replaces the original Claude Code/Codex CLI agent steps
with one SDK coding agent created by `createBitRouterSmithersAgent`. The agent
has bounded `read`, `write`, `edit`, `grep`, and `bash` tools rooted at the
prepared repository. Requests flow through the isolated BitRouter daemon so
that every midstream tool-followup request receives Smithers workflow/node/run
identity headers.

The Smithers workflow designates `outputs.score` as its eval output. Every case
requires:

```json
{
  "status": "finished",
  "outputContains": {
    "resolved": 1,
    "all_p2p_pass": true,
    "candidate_applied": true,
    "testpatch_applied": true,
    "timed_out": false
  }
}
```

`result.passed` is therefore an objective binary terminal reward. Merely
finishing the workflow does not pass. The scorer restores pristine tests,
applies the hidden official test patch, runs the real suite, and requires all
FAIL_TO_PASS and PASS_TO_PASS tests to pass. Gold patches and hidden metadata
never enter Smithers input, prompts, the public tool root, or the BitRouter
trace archive.

The reward chain has already been preflighted on this host with
`iterative__dvc_0.30.0_0.30.1`: the official image produced `resolved=1`,
F2P 1/1, P2P 12/12, and no timeout in 54.6 seconds when scored with the gold
patch.

## Dataset split

The seven gold-verified DVC cases are split by ascending SHA-256 of:

```text
smithers@43df9edd4f44c5fc5442bf91f53ddb83ce8c3002|
bitrouter-sweevo-mvp-v1|<instance_id>
```

The first three are training cases; the remaining four are paired evaluation
cases. This precommitted split prevents post-result cherry-picking.

Training:

- `iterative__dvc_2.21.1_2.21.2`
- `iterative__dvc_0.92.0_0.92.1`
- `iterative__dvc_0.30.0_0.30.1`

Paired baseline/holdout:

- `iterative__dvc_1.0.0b6_1.0.0`
- `iterative__dvc_1.11.12_1.11.13`
- `iterative__dvc_0.91.2_0.91.3`
- `iterative__dvc_1.6.3_1.6.4`

The MVP therefore runs four all-strong baseline cases, three disjoint training
cases, and the same four holdout cases with the frozen candidate: eleven full
case runs, concurrency one. Four holdout cases demonstrate the real mechanism;
they do not support a claim of production-wide statistical generalization.

## Supervision and learning

The starting policy maps `strong` and `economy` to the exact provider-qualified
model ids above, defaults to `strong`, enables adequacy exploration, disables
opening exploration, and treats both tiers as tool-safe. Finalization requests
are never explored.

1. Run the four paired evaluation identities with a frozen all-strong policy.
2. Strictly join ingress trace, policy decision, provider usage/charge evidence,
   and Smithers terminal outcome for every request and run.
3. Aggregate normalized strong spend by eligible midstream workflow-state
   request key. Select the highest-spend unpinned key, with a lexical tie-break.
4. Run the three disjoint training cases with exploration targeted to that exact
   key only. Other keys remain strong.
5. Credit a Kimi trial only when its complete SWE-EVO run passes the terminal
   hidden-test reward. Failed or incomplete runs cannot increment semantic
   success.
6. Require two positive trials from two distinct semantic task identities before
   locking the key to economy. With three training cases, one failure is
   tolerated; fewer than two positives leaves the route strong.
7. Evolve and freeze twice from the same evidence. Require byte-identical YAML
   and identical semantic digests.
8. Run the same four evaluation cases against the frozen candidate with learning
   disabled. No holdout evidence may modify the candidate.

Optimizing one exact key keeps terminal credit attributable. A later extension
may chain multiple independently accepted keys, but the MVP must not optimize
several keys under one terminal reward.

## Workspace isolation and security

Each phase contains:

```text
phase/
  public/<case-id>/repo/   # only tree visible to model tools
  private/dataset/         # instances, hidden test patches, gold patches
  router/                  # isolated config, policy, DB, traces, usage
  smithers/                # cases, DB, reports
  artifacts/               # sanitized evidence and reports
```

Smithers runs with `--root phase/public`, and `SWEEVO_WORKROOT` points beneath
that root. The deterministic score node may read `phase/private/dataset`; model
tools may not. Directories use mode `0700`, configs and policy artifacts use
`0600`, and child processes inherit umask `0077`. The final artifact scan rejects
OAuth tokens, bearer keys, home-directory auth paths, hidden patches in public
outputs, and unexpected absolute paths.

The implementation never edits the host Smithers checkout, host BitRouter
config, host Codex config, or active policy. It never publishes a candidate
automatically.

## Budget and failure handling

The current BitRouter Cloud balance is approximately $14.75. The MVP uses a
$1.00 actual-cloud-debit pilot checkpoint and a default $5.00 experiment ceiling;
it never initiates a top-up. Increasing that ceiling requires explicit user
approval.

The supervisor runs cases individually, checks cloud balance/settlement before
and after each case, and refuses to start another case when the remaining
experiment allowance is below its conservative bound. Agent steps and outputs
are bounded. A provider request already in flight may cause a bounded overshoot;
the report records any overshoot explicitly rather than claiming a strict
transactional cap.

The experiment fails closed on:

- provider/model resolution mismatch;
- missing or duplicated evidence joins;
- unknown, estimated-only, or unmatched economy charges, or a subscription
  request without complete provider-reported usage for normalization;
- missing strong usage needed for normalized costing;
- grader timeout, invalid candidate/test patch application, or score parse
  failure;
- changed baseline/holdout identities or critical metadata;
- candidate YAML nondeterminism;
- credential leakage;
- budget exhaustion.

Timeouts and retries count toward cost. A valid model failure is a quality result,
not infrastructure failure. Infrastructure failures may be retried only under a
new attempt id while preserving all prior usage and charges.

## Acceptance gates

The candidate is accepted only when all of the following hold:

1. baseline and holdout contain exactly the same four case identities;
2. holdout passes at least as many cases as baseline, so this small sample allows
   no additional failure;
3. no case marked critical regresses;
4. normalized cost per successful workflow falls by at least 20%;
5. at least one eligible request key is locked to economy from two distinct
   successful training tasks;
6. every trace, decision, usage record, charge, and terminal outcome has a
   complete one-to-one integrity join;
7. the two frozen YAML exports are byte-identical and have the same semantic
   digest;
8. actual cloud debit remains within the approved ceiling apart from any
   explicitly reported bounded in-flight overshoot;
9. provenance and secret scans pass.

If any gate fails, the supervisor exits with a rejected or inconclusive result,
retains evidence, and leaves the active policy unchanged. It must not re-split
cases, relax quality, or reinterpret missing evidence to manufacture acceptance.

## Artifacts

The run directory must contain:

- `experiment-manifest.json` with commits, hashes, Docker digests, platform,
  CLI versions, model/provider ids, pricing, budget, split seed, and limits;
- immutable baseline, training, and holdout inputs and per-case reports;
- sanitized traces, policy decisions, normalized provider usage, settlement
  receipts, and terminal reward JSONL;
- strict BitRouter evidence bundles for all phases;
- `policy-candidate.yaml` plus two independent freeze outputs and hashes;
- `optimization-report.json` and `optimization-report.md` containing quality,
  normalized cost, actual debit, tokens, cache use, retries, provider share,
  request-key spend, offload share, gates, and caveats;
- a command transcript sufficient to reproduce the experiment without secrets.

## Verification strategy

Implementation follows TDD:

1. unit tests for split determinism, output reward projection, normalized Codex
   subscription costing, cloud settlement costing, cost-weighted target
   selection, budget stopping, and provenance/secret validation;
2. contract tests for the real provider-qualified config and route resolution;
3. fake-provider integration tests retained as deterministic mechanism tests;
4. offline gold-grader tests proving Smithers output becomes terminal reward;
5. one bounded live provider smoke before the $1 checkpoint;
6. the complete four/three/four online experiment;
7. a final completion audit against every acceptance gate and requested
   deliverable.

No result is described as a real E2E success until the online smoke and complete
paired experiment both finish with authoritative evidence.
