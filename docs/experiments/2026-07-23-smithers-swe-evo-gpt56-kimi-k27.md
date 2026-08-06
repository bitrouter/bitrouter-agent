# Smithers SWE-EVO reward-router MVP experiment

Date: 2026-07-23

Suite: `swe-evo-dvc-gpt56-kimi-k27-v1`

Result: **REJECTED**

## Executive result

The MVP validated reward attribution, persistence, and deterministic export but
rejected the learned policy. `bitrouter-agent` supervised real Smithers terminal
rewards, the PR #717 policy router learned an economy lock from three successful
training tasks, and two independent exports produced the same YAML bytes. The
paired holdout then found a real regression: one of four cases exhausted the
40-step agent loop and failed to produce the required final JSON object.

A post-run audit also found that this v7 YAML disabled exploration but retained
`adequacy.enabled: true`, so request-level learning could still mutate routing
during holdout. That invalidates the original “holdout learning disabled” claim,
but it cannot rescue the candidate: the measured candidate already failed both
quality and cost-per-success gates and remains rejected.

The candidate therefore failed both acceptance gates:

- quality fell from 4/4 to 3/4, a 25 percentage-point drop against a zero-drop
  threshold;
- normalized cost per successful case rose from $1.322358 to $1.687300, a
  **27.60% regression** against a 20% savings threshold.

This result does not support a 90% real-workflow savings claim. It shows why the
router must be trained and evaluated on workflow outcome and trajectory cost,
not inferred from model price ratios alone.

## Frozen experiment contract

| Item | Frozen value |
| --- | --- |
| Strong route | `openai-codex:gpt-5.6-sol` |
| Economy route | `bitrouter:moonshotai/kimi-k2.7-code` |
| Smithers | `0.29.0`, commit `43df9edd4f44c5fc5442bf91f53ddb83ce8c3002` |
| bitrouter-agent | commit `a4521b3120d9dcb6b52d2be5ee67e1a441c50c2b` |
| BitRouter | `1.0.0-alpha.27`, PR #717-based branch; exact source commit and executable hash missing from the v7 manifest |
| Evaluation / training | 4 paired holdout cases / 3 disjoint training cases |
| Training episodes | 1, with reward applied after each case |
| Quality threshold | no lost holdout cases |
| Cost threshold | at least 20% lower normalized cost per success |
| Cloud budget | $5 total, $1 next-case admission bound |

The strong route used frozen API-equivalent normalization rates of $5/M
uncached input, $0.50/M cache read, $5/M cache write, and $30/M
output/reasoning. This is a comparison metric, not an incremental Codex
subscription cash charge. Kimi cost came only from request-scoped authoritative
BitRouter Cloud receipts.

The baseline and holdout used the same four identities:

- `iterative__dvc_1-0-0b6_1-0-0`
- `iterative__dvc_1-11-12_1-11-13`
- `iterative__dvc_0-91-2_0-91-3`
- `iterative__dvc_1-6-3_1-6-4`

## What the router learned

Baseline normalized spend selected this exact request key:

```text
smithers|chat_completions|recovery|swe-evo-bitrouter|implement|bash|high|large|likely_recovery|high|medium|high|low|high|medium|requires_structured_tools
```

Its baseline normalized spend was 3,405,677 micro-USD. The online cadence sent
the first matching request to strong and later matches to Kimi. Each successful
Smithers case then supplied an independent terminal semantic reward:

| Training case | Result | Requests (strong / Kimi) | Kimi debit |
| --- | ---: | ---: | ---: |
| `2.21.1→2.21.2` | pass | 12 / 1 | $0.008998 |
| `0.92.0→0.92.1` | pass | 14 / 8 | $0.069458 |
| `0.30.0→0.30.1` | pass | 18 / 19 | $0.104304 |

The request-level downgrade qualified during case 2. Two distinct positive task
rewards satisfied the semantic lock threshold, and the third case confirmed
that a restarted daemon loaded the lock: matching decisions were emitted as
`exploration_locked`, with `request_qualified=true`, `semantic_successes=2`,
and `locked=true`. All three training tasks eventually contributed distinct
semantic-success evidence.

The frozen YAML contains one learned route to `economy` and has
`explore_enabled: false`, but it still had `adequacy.enabled: true`. Two exports
were byte-identical:

```text
SHA-256 93b820dce84b334f7bd03a202cef192c8d164cbad09b86bb8838111325bf390b
```

## Paired holdout measurement

| Metric | All-strong baseline | Frozen candidate |
| --- | ---: | ---: |
| Successful cases | 4 / 4 | 3 / 4 |
| Requests | 58 | 107 |
| Strong requests | 58 | 49 |
| Kimi requests | 0 | 58 |
| Kimi request share | 0% | 54.21% |
| Normalized total cost | $5.289431 | $5.061901 |
| Normalized cost per success | $1.322358 | $1.687300 |
| Actual holdout Cloud debit | $0 | $0.462205 |
| Uncached input tokens | 949,835 | 980,505 |
| Cache-read tokens | 399,872 | 2,563,941 |
| Output tokens | 9,166 | 21,128 |
| Reasoning tokens | 2,178 | 1,522 |

The candidate reduced raw normalized total cost by only 4.30%. It did not
reduce cost per successful case: that metric regressed by 27.60% because the
candidate made 84% more requests and lost one result. The learned route removed
only nine strong calls while adding 58 Kimi calls.

The failed case was `iterative__dvc_0-91-2_0-91-3`. Its candidate trajectory
made exactly 40 model requests: 33 Kimi and 7 strong. It reached the configured
`stepCountIs(40)` limit while still emitting tool calls. The AI SDK then raised
`AI_NoObjectGeneratedError` because the final response text was empty, so the
Smithers `implement` task failed before diff capture or hidden Docker scoring.
This is a semantic/trajectory regression, not a provider transport failure.

The other holdout cases passed official scoring. No baseline, training, or
holdout provider request recorded a transport error in this run.

## Evidence and audit gates

| Gate | Result | Evidence |
| --- | --- | --- |
| Exact paired 4-case identities | pass | baseline and holdout identity sets match |
| Baseline quality | pass | 4/4, all `resolved=1` |
| Disjoint training quality | pass | 3/3 |
| Independent semantic rewards | pass | three distinct task IDs; threshold was two |
| Learned target lock | pass | persisted ledger and restarted-daemon decisions |
| Deterministic YAML | pass | two identical files and hash above |
| Holdout learning disabled | **fail** | exploration was off, but `adequacy.enabled` remained true |
| Holdout quality | **fail** | 3/4; required 4/4 |
| Cost per success | **fail** | -27.60% savings; required at least +20% |
| Baseline evidence joins | pass | 58/58 trace-cost and 58/58 trace-reward |
| Training evidence joins | pass | 13/13, 22/22, and 37/37 |
| Holdout evidence joins | pass | 107/107 trace-cost and 107/107 trace-reward |
| Settlement completeness | pass | zero unknown charges in every evidence bundle |
| Cloud budget | pass | $0.644965 total training+holdout debit; no overshoot |
| Wallet reconciliation | **mismatch** | $0.920739 balance delta vs $0.644965 scoped receipts |
| Agent/Smithers source immutability | pass | both pinned worktrees clean at recorded commits |
| BitRouter source provenance | **fail** | version/path recorded; source commit and executable SHA-256 absent |
| Docker/input provenance | pass | seven image digests and input hashes recorded |
| Artifact secret scan | pass | 83 generated text artifacts scanned after excluding benchmark worktrees |

The account-level wallet difference was 275,774 micro-USD. The experiment
cannot attribute that difference to its request IDs, so the wallet
reconciliation gate is not claimed as matched. Request-scoped authoritative
receipts remain the debit source of truth; the wallet snapshot is only a
cross-check and may include unrelated account activity or timing effects.

The final secret scan initially reported a third-party DVC source field named
`secret` under a temporary public benchmark checkout. The scanner was corrected
to exclude the phase `public` and `private` benchmark worktrees while continuing
to scan generated configs, traces, decisions, usage, evidence, and reports. The
corrected scan passed on the existing run; it did not suppress or whitelist a
credential value.

### Post-run audit corrections

The implementation branch now makes future frozen policies set both
`adequacy.enabled: false` and `explore_enabled: false`, and the agent rejects a
candidate that does not. It also retains a process-local maximum of three
downgraded requests per tracked session; that in-memory LRU allowance resets on
daemon restart or eviction and is not a persistent lifetime quota. Finally,
future manifests hash each resolved executable and record its exact Git
commit/dirty state when the binary is inside a Git checkout.

These are post-run fixes. They do not retroactively validate v7, and tuning the
guard from this failed case means the same four cases are no longer an untouched
holdout for the next policy claim.

## Why this was not 90% cheaper

A 90% fixture saving assumes that a cheap model replaces an expensive call at
roughly the same call count, token volume, and success rate. None of those
assumptions held end to end:

1. Only one exact key was eligible for offload, so 49 strong calls remained.
2. The candidate doubled total request count from 58 to 107.
3. Candidate cache-read volume rose from 0.40M to 2.56M tokens.
4. One Kimi-heavy trajectory exhausted the 40-step loop and produced no final
   structured result.
5. Cost was evaluated per successful workflow, so a lost case dominates a
   small raw-token saving.

The correct real-run statement is therefore: the frozen candidate's raw
normalized total cost was 4.30% lower, but normalized cost per success was
27.60% worse and the policy was rejected.

## MVP decision and next iteration

The current branch is sufficient to run the next honest MVP experiment: it can
execute real workflows, supervise terminal rewards, persist learning, freeze a
deterministic non-learning policy, and reject bad candidates. This v7 run itself
does not satisfy the complete frozen-holdout or BitRouter-provenance contract,
and three training cases are not sufficient to produce a generally useful
Smithers cost policy.

The next iteration should preserve the same fail-closed evaluation and improve
the learning signal and route granularity:

1. Validate the new session guard on a new untouched holdout. Make a successful
   terminal outcome necessary but not sufficient for positive lock reward, with
   an efficiency constraint such as normalized trajectory cost relative to an
   all-strong reference.
2. Treat step-limit/no-final-object outcomes as explicit negative semantic
   reward and pin the responsible key back to strong.
3. Split repeated recovery states with trajectory features such as consecutive
   same-key count or remaining step budget. The current key cannot distinguish
   a useful early `bash` recovery from a late tool-loop spiral.
4. Require training coverage across more tasks before freezing and expand the
   paired holdout before making savings claims.
5. Keep request-scoped receipt accounting authoritative and run wallet
   reconciliation in a quiet account window if an account-level match is a
   release gate.

No accepted YAML should be shipped from this run. The deterministic candidate
is retained only as reproducible rejected evidence.
