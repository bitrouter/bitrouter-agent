# Smithers SWE-EVO policy-router MVP

This example lets `bitrouter-agent` supervise the PR #717 policy router over a
real Smithers SWE-EVO workflow. The strong tier is exactly
`openai-codex:gpt-5.6-sol`; the economy tier is exactly
`bitrouter:moonshotai/kimi-k2.7-code`.

The experiment optimizes one exact mid-workflow request key. It runs four
all-strong baseline cases, three disjoint online-training cases, freezes the
learned route twice, then reruns the same four evaluation cases with the frozen
YAML. A candidate is accepted only when all four cases still resolve, normalized
cost per success falls by at least 20%, Cloud evidence is authoritative, and the
Cloud debit stays within the configured budget.

## Safety and cost semantics

- Gold patches, hidden test patches, and F2P/P2P identities stay under
  `.local/smithers-swe-evo/private`. They never enter a public case or prompt.
- The Codex tier is normalized at the frozen API-equivalent rates: $5/M
  uncached input, $0.50/M cache read, $5/M cache write, and $30/M
  output/reasoning. It is not counted as incremental cash debit because the
  provider uses the host Codex subscription.
- The Kimi tier uses only its authoritative request-scoped BitRouter Cloud
  receipt. Wallet balance delta is a separate coverage check: a shortfall fails
  closed, while any excess is reported as unattributed concurrent account
  traffic and is not charged to the experiment.
- The default full-run ceiling is $5, with a conservative $1 next-case
  admission bound. The scripts never top up the account.
- Determinism refers to the frozen YAML bytes, not model outputs or benchmark
  outcomes. Four holdout cases validate the mechanism, not broad statistical
  generalization.
- During one daemon lifetime, a frozen route admits at most three downgraded
  requests per tracked agent session; later matches escalate to strong so one
  cheap model cannot monopolize a long tool loop. The in-memory LRU allowance
  resets on daemon restart or session eviction, so it is a bounded safety guard,
  not a persistent lifetime quota.

## Reproduce

Use the pinned Smithers checkout and PR #717 binary shown below:

```bash
export BITROUTER_SMITHERS_ROOT=/Users/archer/code/bitrouter/bitrouter-ws/repos/smithers
export BITROUTER_BIN=/Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter

pnpm install --frozen-lockfile
pnpm build
pnpm exec tsx examples/smithers-swe-evo/prepare-dataset.ts \
  --out .local/smithers-swe-evo
pnpm exec tsx examples/smithers-swe-evo/verify-gold.ts \
  --data .local/smithers-swe-evo/private
```

The provider smoke sends one bounded request to each exact model (16 tokens for
Codex and 128 for reasoning-first Kimi) and requires request-scoped Kimi
settlement to reconcile with the wallet delta:

```bash
pnpm exec tsx examples/smithers-swe-evo/smoke-models.ts \
  --bitrouter-bin "$BITROUTER_BIN" \
  --config examples/smithers-swe-evo/bitrouter.yaml \
  --out .local/smithers-swe-evo/provider-smoke
```

Run the complete bounded optimizer after the fairness gate and provider smoke:

```bash
node dist/bin.js optimize \
  --smithers-workflow examples/smithers-swe-evo/workflow.tsx \
  --smithers-cases .local/smithers-swe-evo/evaluation.cases.jsonl \
  --smithers-training-cases .local/smithers-swe-evo/training.cases.jsonl \
  --smithers-private-data .local/smithers-swe-evo/private \
  --smithers-provenance-path "$BITROUTER_SMITHERS_ROOT/examples/swe-evo/workflow/harness.ts" \
  --smithers-provenance-path "$BITROUTER_SMITHERS_ROOT/examples/swe-evo/workflow/prompts.ts" \
  --smithers-provenance-path "$BITROUTER_SMITHERS_ROOT/examples/swe-evo/harness" \
  --smithers-suite swe-evo-bitrouter-mvp-v1 \
  --smithers-bin node_modules/.bin/smithers \
  --bitrouter-config examples/smithers-swe-evo/bitrouter.yaml \
  --bitrouter-bin "$BITROUTER_BIN" \
  --min-evaluation-cases 4 \
  --max-evaluation-cases 4 \
  --max-quality-drop 0 \
  --min-cost-reduction 0.2 \
  --max-training-episodes 1 \
  --max-cloud-debit-usd 5 \
  --max-cloud-case-usd 1 \
  --process-timeout-ms 3600000 \
  --out-dir .local/smithers-swe-evo/experiment
```

The source config and policy are copied into isolated phase workspaces. The
command does not mutate `examples/smithers-swe-evo/bitrouter.yaml` or the
starting `policy-lock.yaml`. The final candidate and JSON/Markdown evidence are
written beneath `experiment/smithers-optimization`.
