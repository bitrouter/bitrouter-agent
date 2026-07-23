# Smithers reward-supervised policy optimization

`bitrouter-agent optimize --smithers-workflow …` runs an isolated experiment
that turns Smithers terminal eval results into evidence for BitRouter's policy
router. This is evolutionary/contextual-bandit-style optimization: it does not
update model weights or run PPO. It trials a cheaper route, credits it only when
the complete workflow passes, and materializes qualified evidence into a frozen
YAML policy.

## MVP contract

The supervisor owns the experiment lifecycle while keeping the source
`bitrouter.yaml`, source policy lock, and active database read-only:

```mermaid
flowchart LR
  B["Strong baseline\nfixed 20–30 cases"] --> K["Select one request key"]
  K --> T["Target-scoped economy trial"]
  T --> R["Smithers terminal reward"]
  R --> E["BitRouter evidence ledger"]
  E --> Y["Frozen candidate YAML\nexported twice"]
  Y --> H["Fresh holdout\nsame fixed cases"]
  H --> G{"Quality and cost gates"}
  G -->|pass| A["Accepted candidate"]
  G -->|fail| X["Rejected; evidence retained"]
```

The default acceptance gates are:

- the baseline and candidate use the same 20–30 case identities and critical
  metadata;
- absolute pass-rate loss is at most 5 percentage points;
- no new critical case fails;
- cost per successful workflow falls by at least 20%;
- every phase passes BitRouter's strict trace ↔ usage ↔ policy-decision ↔
  terminal-outcome integrity join, and all usage has authoritative charge
  evidence;
- Cloud debit stays within budget, and the account wallet delta is at least the
  authoritative request-scoped debit (any excess remains unattributed);
- two independent `policy evolve --output … --freeze` calls produce identical
  bytes; the frozen policy disables both exploration and the adequacy learner,
  while retaining its explicit process-local session downgrade guard.

The CLI exits with code `2` when a valid experiment produces a rejected
candidate. Evidence and the candidate remain available for diagnosis; the
source/active policy is never published automatically.

## Prerequisites

- Smithers CLI `0.29.x` and a workflow that imports
  `createBitRouterSmithersAgent` from `@bitrouter/agent/smithers`.
- A BitRouter binary containing the policy-router interfaces based on PR #717:
  Smithers identity, target-scoped exploration, terminal reward feedback, and
  frozen candidate export.
- A preset-bound policy with `strong` and `economy` tiers, adequacy exploration
  enabled, and complete pricing for both selected models.
- A deterministic eval cases file. Mark safety-critical cases with
  `metadata.critical: true`.

Example workflow agent:

```ts
import { createBitRouterSmithersAgent } from '@bitrouter/agent/smithers';

export const worker = createBitRouterSmithersAgent({
  workflowId: 'release-review',
  model: '@release-review',
});
```

The adapter obtains the current isolated router URL and experiment identity
from the supervisor. It attaches Smithers `runId` and `nodeId` to every request,
which makes terminal rewards joinable without parsing prompts or relying on
array position.

## Run

```bash
bitrouter-agent optimize \
  --smithers-workflow eval/release-review.tsx \
  --smithers-cases eval/release-review.cases.jsonl \
  --smithers-training-cases eval/release-review.train.jsonl \
  --smithers-suite release-review-v1 \
  --smithers-bin ./node_modules/.bin/smithers \
  --bitrouter-config ./bitrouter.yaml \
  --bitrouter-bin ./target/release/bitrouter \
  --out-dir ./artifacts/release-review \
  --yes
```

`--smithers-training-cases` defaults to the fixed evaluation set. Provide
`--request-key` to choose an exact policy key; otherwise the supervisor selects
the eligible, unpinned, non-opening/non-finalization baseline key with the
greatest normalized spend, with a lexical tie-break.

The result directory contains isolated baseline/training/holdout configs,
databases, Smithers reports, traces, routing decisions, metering usage, reward
JSONL, a strict BitRouter evidence bundle for every phase, two candidate
exports, and:

- `policy-candidate.yaml` — frozen, deterministic deployment candidate;
- `optimization-report.json` — quality, critical-case, cost, target-key, digest,
  and acceptance evidence;
- `optimization-report.md` — a human-readable rendering of the same result;
- `experiment-manifest.json` — input, source, command, Git, and Docker-image
  provenance, including executable SHA-256 and detectable executable-source Git
  commit/dirty state.

On POSIX systems, the run/workspace directories are private (`0700`), copied
configs and policy artifacts are `0600`, and supervised Smithers/BitRouter
processes inherit a `0077` file-creation mask. Process timeouts terminate the
whole supervised process group and escalate to a forced kill after a bounded
grace period.

The final credential scan covers generated configs, reports, traces, routing
decisions, usage, and evidence. It excludes the phase `public` and `private`
benchmark worktrees: those directories are frozen inputs/temporary repository
checkouts rather than publishable artifacts, and ordinary third-party source
fields such as `secret` would otherwise create false positives.

## Production interpretation

The local E2E fixture proves mechanism and accounting with deterministic fake
strong/economy providers. It does not prove that a real economy model preserves
quality on a real workflow. For production, freeze the Smithers case set and
prompts, use provider-reported or reconciled billing, pin model/provider
versions, and repeat the experiment before promoting the candidate through
normal review. Optimize one request key at a time so the reward remains
attributable.

The first real GPT-5.6/Kimi SWE-EVO experiment is retained as a rejected run in
[the experiment report](experiments/2026-07-23-smithers-swe-evo-gpt56-kimi-k27.md).
It demonstrated that terminal success alone can lock a route that later causes
a longer tool loop on holdout. The branch now freezes the learner off and adds a
process-local downgrade-count guard, but those post-run fixes are not evidence
for the retained v7 result. A production follow-up must use a new untouched
holdout, make successful terminal reward necessary but not sufficient, add a
trajectory cost/step bound, and send negative semantic feedback for step-limit
or missing-final-object failures.
