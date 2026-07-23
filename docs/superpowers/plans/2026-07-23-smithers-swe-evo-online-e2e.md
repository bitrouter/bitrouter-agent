# Real Smithers SWE-EVO Online E2E Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `bitrouter-agent` run and measure a real Smithers SWE-EVO baseline → terminal-reward training → deterministic policy freeze → paired holdout using `gpt-5.6-sol` and `kimi-k2.7-code`.

**Architecture:** Extend the existing Smithers supervisor with deterministic one-case shards, public/private work roots, provider-aware normalized costing, a request-scoped cloud budget, provenance, and cost-weighted request-key selection. Add a thin workflow adapter that reuses the pinned Smithers SWE-EVO harness and hidden Docker scorer without modifying the Smithers checkout. Keep BitRouter PR #717-compatible policy learning as the only learner and retain the deterministic fake-provider E2E as a mechanism test.

**Tech Stack:** TypeScript 5.6, Node.js 22.22+, pnpm, Vitest, Smithers 0.29.0, AI SDK 7, BitRouter `1.0.0-alpha.27`, SQLite, Docker Desktop `linux/amd64`, YAML.

## Global Constraints

- Strong route is exactly `openai-codex:gpt-5.6-sol`; economy route is exactly `bitrouter:moonshotai/kimi-k2.7-code`.
- Primary KPI is normalized API-equivalent cost per successful workflow; actual BitRouter Cloud debit is a separate metric.
- Strong normalization rates are 5, 0.5, 5, and 30 micro-USD/token for uncached input, cache read, cache write, and output/reasoning respectively.
- Economy normalized cost and actual debit use authoritative BitRouter Cloud request charges; no estimated-only economy charge is accepted.
- Training cases are `2.21.1→2.21.2`, `0.92.0→0.92.1`, and `0.30.0→0.30.1`; paired baseline/holdout cases are `1.0.0b6→1.0.0`, `1.11.12→1.11.13`, `0.91.2→0.91.3`, and `1.6.3→1.6.4`.
- Run concurrency is one. Baseline and holdout must both contain exactly four identical case identities; quality loss allowed by the MVP is zero cases.
- The candidate needs at least 20% normalized cost-per-success reduction and an economy lock backed by two distinct successful training tasks.
- Actual Cloud debit defaults to a $5.00 ceiling with a $1.00 conservative per-case admission bound. No top-up is allowed.
- The Smithers checkout at `43df9edd4f44c5fc5442bf91f53ddb83ce8c3002`, host BitRouter config, host Codex config, source policy, and active databases remain read-only.
- Model tools see only `phase/public/<case-id>/repo`; dataset rows, test patches, and gold patches stay under `phase/private` with mode `0700`/`0600`.
- A case already in flight may cause a bounded budget overshoot; report it explicitly and never describe the ceiling as transactional.
- Do not claim real E2E success until the complete 4/3/4 online experiment and evidence audit finish.

## File Structure

Create these focused units:

- `src/smithers/cases.ts` — strict JSONL parsing, one-case shard creation, safe case directory names, and report aggregation.
- `src/smithers/cost.ts` — metering JSONL parsing, provider/model validation, normalized cost, authoritative cloud debit, token/provider rollups, and cost-weighted key selection.
- `src/smithers/budget.ts` — cumulative request-scoped cloud budget admission and bounded overshoot reporting.
- `src/smithers/cloud.ts` — machine-readable wallet balance snapshots and reconciliation support.
- `src/smithers/provenance.ts` — file/tree hashes, executable versions, Docker digests, source commits, and manifest serialization.
- `src/smithers/candidate.ts` — deterministic candidate and exact economy-lock validation.
- `src/smithers/markdown.ts` — deterministic human-readable experiment report.
- `examples/smithers-swe-evo/prepare-dataset.ts` — download, validate, split, and materialize the seven official DVC rows without hidden-data leakage.
- `examples/smithers-swe-evo/harness.ts` — load private rows and call the pinned official prepare/diff/scorer functions.
- `examples/smithers-swe-evo/workflow.tsx` — one long-horizon SDK coding task plus deterministic diff and hidden score tasks.
- `examples/smithers-swe-evo/verify-gold.ts` — run the official gold check against the prepared private dataset.
- `examples/smithers-swe-evo/smoke-models.ts` — bounded exact-route provider smoke plus request-scoped settlement audit.
- `examples/smithers-swe-evo/bitrouter.yaml` and `policy-lock.yaml` — real provider-qualified experiment configuration.
- `examples/smithers-swe-evo/README.md` — exact offline, smoke, and full-run commands.

Modify these existing units:

- `src/smithers/workspace.ts` — add public/private roots and private dataset copying.
- `src/smithers/metrics.ts` — consume provider-aware cost summaries instead of treating subscription charge zero as cost zero.
- `src/smithers/supervisor.ts` — run one-case Smithers evals sequentially, budget between cases, generate manifest/report, select by spend, and validate the candidate lock.
- `src/smithers/config.ts` and `src/commands/optimize.ts` — expose private-data, provenance, normalization, budget, and four-case MVP flags.
- Existing tests and fake fixtures — preserve mechanism coverage while adding 4/3/4 fixtures.

---

### Task 1: Deterministic case shards and report aggregation

**Files:**
- Create: `src/smithers/cases.ts`
- Create: `src/smithers/cases.test.ts`
- Modify: `src/smithers/report.ts`
- Modify: `src/smithers/report.test.ts`

**Interfaces:**
- Consumes: Smithers JSONL cases and `SmithersEvalReport` from `src/smithers/report.ts`.
- Produces: `parseSmithersCases(raw: string): SmithersCase[]`, `materializeCaseShards(casesPath: string, directory: string): Promise<SmithersCaseShard[]>`, `safeCaseDirectory(id: string): string`, and `combineSmithersReports(suiteId: string, reports: SmithersEvalReport[]): SmithersEvalReport`.

- [ ] **Step 1: Write the failing parser and aggregation tests**

```ts
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  combineSmithersReports,
  materializeCaseShards,
  parseSmithersCases,
  safeCaseDirectory,
} from './cases';

describe('Smithers case isolation', () => {
  const raw = [
    JSON.stringify({ id: 'b/c', input: { n: 1 }, expected: { status: 'finished' } }),
    JSON.stringify({ id: 'a', input: { n: 2 }, expected: { status: 'finished' } }),
  ].join('\n') + '\n';

  it('preserves source order, rejects duplicate ids, and emits private one-case shards', async () => {
    expect(parseSmithersCases(raw).map((row) => row.id)).toEqual(['b/c', 'a']);
    expect(() => parseSmithersCases(`${raw}${raw.split('\n')[0]}\n`)).toThrow('duplicate Smithers case id');
    expect(safeCaseDirectory('b/c')).toBe('b_c');
    const dir = await mkdtemp(path.join(tmpdir(), 'smithers-cases-'));
    const casesPath = path.join(dir, 'cases.jsonl');
    await writeFile(casesPath, raw, { mode: 0o600 });
    const shards = await materializeCaseShards(casesPath, path.join(dir, 'shards'));
    expect(shards.map((row) => row.caseId)).toEqual(['b/c', 'a']);
    expect((await readFile(shards[0]!.path, 'utf8')).trim().split('\n')).toHaveLength(1);
  });

  it('combines reports while preserving one-to-one case and run identities', () => {
    const result = combineSmithersReports('suite', [
      { suiteId: 'suite', summary: { total: 1, passed: 1, failed: 0 }, results: [{ caseId: 'a', runId: 'ra', status: 'finished', passed: true, durationMs: 1, critical: false, metadata: {} }] },
      { suiteId: 'suite', summary: { total: 1, passed: 0, failed: 1 }, results: [{ caseId: 'b', runId: 'rb', status: 'finished', passed: false, durationMs: 2, critical: false, metadata: {} }] },
    ]);
    expect(result.summary).toEqual({ total: 2, passed: 1, failed: 1 });
    expect(result.results.map((row) => row.caseId)).toEqual(['a', 'b']);
  });
});
```

- [ ] **Step 2: Run the focused tests and verify red**

Run: `pnpm exec vitest run src/smithers/cases.test.ts src/smithers/report.test.ts`

Expected: FAIL because `src/smithers/cases.ts` and aggregation exports do not exist.

- [ ] **Step 3: Implement strict case parsing, shards, and aggregation**

```ts
export interface SmithersCase {
  id: string;
  input: Record<string, unknown>;
  expected: unknown;
  annotations: Record<string, unknown>;
}

export interface SmithersCaseShard {
  caseId: string;
  path: string;
}

export function safeCaseDirectory(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9._-]/g, '_');
  if (!safe || safe === '.' || safe === '..') throw new Error(`unsafe Smithers case id: ${id}`);
  return safe;
}

export function parseSmithersCases(raw: string): SmithersCase[] {
  const rows = raw.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
    const decoded = JSON.parse(line) as Record<string, unknown>;
    if (typeof decoded.id !== 'string' || !decoded.id.trim()) throw new Error(`Smithers case line ${index + 1} id must be non-empty`);
    if (!decoded.input || typeof decoded.input !== 'object' || Array.isArray(decoded.input)) throw new Error(`Smithers case ${decoded.id} input must be an object`);
    return { id: decoded.id, input: decoded.input as Record<string, unknown>, expected: decoded.expected, annotations: (decoded.annotations as Record<string, unknown> | undefined) ?? {} };
  });
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) throw new Error(`duplicate Smithers case id: ${row.id}`);
    seen.add(row.id);
  }
  if (rows.length === 0) throw new Error('Smithers cases file is empty');
  return rows;
}
```

Implement `materializeCaseShards` with `mkdir(..., { mode: 0o700 })`, one JSON line plus newline per `0600` shard, and implement `combineSmithersReports` by concatenating results then calling the same duplicate/summary invariants used by `parseSmithersReport`.

- [ ] **Step 4: Run tests and typecheck**

Run: `pnpm exec vitest run src/smithers/cases.test.ts src/smithers/report.test.ts && pnpm typecheck`

Expected: PASS with no TypeScript diagnostics.

- [ ] **Step 5: Commit**

```bash
git add src/smithers/cases.ts src/smithers/cases.test.ts src/smithers/report.ts src/smithers/report.test.ts
git commit -m "feat(smithers): isolate eval cases"
```

### Task 2: Public/private workspace isolation

**Files:**
- Modify: `src/smithers/workspace.ts`
- Modify: `src/smithers/workspace.test.ts`

**Interfaces:**
- Consumes: `SmithersWorkspaceOptions.sourceConfig`, optional `privateDataSource`, and case ids from Task 1.
- Produces: `SmithersWorkspace.publicRoot`, `privateRoot`, `shardsRoot`, and `prepareCaseRoot(workspace, caseId): Promise<string>`.

- [ ] **Step 1: Add failing isolation and permission tests**

```ts
it('copies hidden data only under private and creates one public root per case', async () => {
  const source = await fixtureWithPolicy();
  const privateSource = path.join(source.root, 'private-source');
  await mkdir(path.join(privateSource, 'instances'), { recursive: true });
  await writeFile(path.join(privateSource, 'instances', 'secret.json'), '{"test_patch":"hidden"}');
  const workspace = await prepareSmithersWorkspace({
    sourceConfig: source.config,
    directory: path.join(source.root, 'phase'),
    port: 45670,
    privateDataSource: privateSource,
  });
  const caseRoot = await prepareCaseRoot(workspace, 'iterative__dvc_1/2');
  await expect(readFile(path.join(workspace.privateRoot, 'instances', 'secret.json'), 'utf8')).resolves.toContain('hidden');
  await expect(access(path.join(workspace.publicRoot, 'instances'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(caseRoot).toBe(path.join(workspace.publicRoot, 'iterative__dvc_1_2'));
  if (process.platform !== 'win32') expect((await stat(workspace.privateRoot)).mode & 0o777).toBe(0o700);
});
```

- [ ] **Step 2: Verify the new test fails**

Run: `pnpm exec vitest run src/smithers/workspace.test.ts`

Expected: FAIL because `privateDataSource`, roots, and `prepareCaseRoot` are absent.

- [ ] **Step 3: Extend the workspace contract**

```ts
export interface SmithersWorkspaceOptions {
  sourceConfig: string;
  policySource?: string;
  privateDataSource?: string;
  directory: string;
  port: number;
  exploreEnabled?: boolean;
}

export interface SmithersWorkspace {
  directory: string;
  configPath: string;
  policyPath: string;
  databasePath: string;
  baseUrl: string;
  publicRoot: string;
  privateRoot: string;
  shardsRoot: string;
}

export async function prepareCaseRoot(workspace: SmithersWorkspace, caseId: string): Promise<string> {
  const directory = path.join(workspace.publicRoot, safeCaseDirectory(caseId));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  return directory;
}
```

Create `public`, `private`, and `shards` beneath each phase. Copy `privateDataSource` recursively to `private` without writing back to the source, chmod directories `0700`, and chmod files `0600`. Preserve the existing isolated config, policy, database, port, and control-socket behavior.

- [ ] **Step 4: Run workspace and existing supervisor tests**

Run: `pnpm exec vitest run src/smithers/workspace.test.ts src/smithers/supervisor.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/smithers/workspace.ts src/smithers/workspace.test.ts
git commit -m "feat(smithers): isolate hidden workflow data"
```

### Task 3: Provider-aware normalized costing and spend-weighted key selection

**Files:**
- Create: `src/smithers/cost.ts`
- Create: `src/smithers/cost.test.ts`
- Modify: `src/smithers/metrics.ts`
- Modify: `src/smithers/metrics.test.ts`
- Modify: `src/smithers/supervisor.test.ts`

**Interfaces:**
- Consumes: BitRouter metering JSONL and decision JSONL.
- Produces: `parseMeteringUsage`, `summarizeUsage`, `phaseMetrics(report, usage, policy)`, and `selectCostWeightedExplorationTarget(decisions, usage, policy)`.

- [ ] **Step 1: Write failing cost and target-selection tests**

```ts
const policy = {
  strong: {
    route: 'openai-codex:gpt-5.6-sol',
    providerId: 'openai-codex',
    modelId: 'gpt-5.6-sol',
    rates: { uncachedInput: 5, cacheRead: 0.5, cacheWrite: 5, output: 30 },
  },
  economy: {
    route: 'bitrouter:moonshotai/kimi-k2.7-code',
    providerId: 'bitrouter',
    modelId: 'moonshotai/kimi-k2.7-code',
  },
} satisfies SmithersCostPolicy;

it('normalizes subscription usage and uses authoritative economy settlement', () => {
  const summary = summarizeUsage(parseMeteringUsage([
    JSON.stringify({ request_id: 's', provider_id: 'openai-codex', model_id: 'gpt-5.6-sol', prompt_tokens: 120, completion_tokens: 15, uncached_input_tokens: 100, cache_read_tokens: 20, cache_write_tokens: 0, output_tokens: 10, reasoning_tokens: 5, usage_origin: 'provider_reported', raw_usage: { input_tokens: 120, output_tokens: 15 }, final_charge_micro_usd: 960, charge_status: 'computed', reconciliation_status: 'not_applicable' }),
    JSON.stringify({ request_id: 'e', provider_id: 'bitrouter', model_id: 'moonshotai/kimi-k2.7-code', prompt_tokens: 100, completion_tokens: 10, uncached_input_tokens: 100, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 10, reasoning_tokens: 0, usage_origin: 'authoritative_receipt', raw_usage: { uncached_input_tokens: 100, output_tokens: 10 }, final_charge_micro_usd: 80, charge_status: 'computed', reconciliation_status: 'computed', reconciliation_attempts: 1, authoritative_receipt: { request_id: 'e', state: 'computed', model_id: 'moonshotai/kimi-k2.7-code', provider_id: 'bitrouter', usage: { uncached_input_tokens: 100, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 10, reasoning_tokens: 0 }, final_charge_micro_usd: 80 } }),
  ].join('\n') + '\n'), policy);
  expect(summary.normalizedCostMicroUsd).toBe(1040);
  expect(summary.actualCloudDebitMicroUsd).toBe(80);
  expect(summary.byProvider['openai-codex']?.requests).toBe(1);
});

it('selects the eligible midstream key with greatest normalized spend', () => {
  const decisions = [
    { request_id: 'cheap', request_key: 'z', workflow_state: 'tool_followup', request_qualified: true, pinned: false, static_tier: 'strong', selected_tier: 'strong' },
    { request_id: 'costly', request_key: 'a', workflow_state: 'tool_followup', request_qualified: true, pinned: false, static_tier: 'strong', selected_tier: 'strong' },
    { request_id: 'opening', request_key: 'opening', workflow_state: 'opening', request_qualified: true, pinned: false, static_tier: 'strong', selected_tier: 'strong' },
  ].map(JSON.stringify).join('\n') + '\n';
  const usageJsonlFor = (rows: Array<readonly [string, number]>) => rows.map(([requestId, outputTokens]) => JSON.stringify({
    request_id: requestId,
    provider_id: 'openai-codex',
    model_id: 'gpt-5.6-sol',
    prompt_tokens: 0,
    completion_tokens: outputTokens,
    uncached_input_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    output_tokens: outputTokens,
    reasoning_tokens: 0,
    final_charge_micro_usd: 0,
    charge_status: 'computed',
    usage_origin: 'provider_reported',
    raw_usage: { input_tokens: 0, output_tokens: outputTokens },
    reconciliation_status: 'not_applicable',
  })).join('\n') + '\n';
  const usage = usageJsonlFor([['cheap', 1], ['costly', 100], ['opening', 1000]]);
  expect(selectCostWeightedExplorationTarget(decisions, usage, policy)).toBe('a');
});
```

- [ ] **Step 2: Verify red**

Run: `pnpm exec vitest run src/smithers/cost.test.ts src/smithers/metrics.test.ts src/smithers/supervisor.test.ts`

Expected: FAIL because provider-aware cost and weighted selection do not exist.

- [ ] **Step 3: Implement exact token and charge semantics**

```ts
export interface SmithersCostPolicy {
  strong: { route: string; providerId: string; modelId: string; rates: { uncachedInput: number; cacheRead: number; cacheWrite: number; output: number } };
  economy: { route: string; providerId: string; modelId: string };
}

export function normalizedStrongCharge(row: MeteringUsageRecord, policy: SmithersCostPolicy): number {
  const rates = policy.strong.rates;
  return Math.round(
    row.uncachedInputTokens * rates.uncachedInput +
    row.cacheReadTokens * rates.cacheRead +
    row.cacheWriteTokens * rates.cacheWrite +
    (row.outputTokens + row.reasoningTokens) * rates.output,
  );
}
```

`parseMeteringUsage` must reject missing/duplicate request ids, negative or unsafe token counts, inconsistent prompt/completion bucket sums, and malformed rows. `summarizeUsage` must require exact provider/model matches and provider-reported token evidence for strong rows, but ignore the strong row's local price as a cash charge and use `normalizedStrongCharge` instead. Economy rows require `usage_origin: authoritative_receipt`, `reconciliation_status: computed`, an integer `final_charge_micro_usd`, and an `authoritative_receipt` whose request id, provider, model, five usage buckets, state, and charge exactly equal the exported row. Reject pending, unknown, estimated, not-charged, or any other provider/model row. Include request count, five token buckets, actual cloud debit, normalized cost, and provider/model rollups.

Replace frequency selection with a request-id join between eligible unpinned midstream decisions and metering rows. Exclude `opening` and `finalization`; reject duplicate/missing joins; rank by descending normalized spend then lexical request key.

- [ ] **Step 4: Make metrics use normalized costs without weakening quality gates**

Extend `SmithersPhaseMetrics` with `actualCloudDebitMicroUsd`, token buckets, and provider/model rollups. Keep zero-success phases inconclusive. Change the MVP evaluation rule so `maxQualityDrop: 0` means candidate passed count cannot fall below baseline passed count.

Run: `pnpm exec vitest run src/smithers/cost.test.ts src/smithers/metrics.test.ts src/smithers/supervisor.test.ts && pnpm typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/smithers/cost.ts src/smithers/cost.test.ts src/smithers/metrics.ts src/smithers/metrics.test.ts src/smithers/supervisor.test.ts
git commit -m "feat(smithers): normalize subscription cost"
```

### Task 4: Cloud budget, candidate validation, and provenance

**Files:**
- Create: `src/smithers/budget.ts`
- Create: `src/smithers/budget.test.ts`
- Create: `src/smithers/cloud.ts`
- Create: `src/smithers/cloud.test.ts`
- Create: `src/smithers/candidate.ts`
- Create: `src/smithers/candidate.test.ts`
- Create: `src/smithers/provenance.ts`
- Create: `src/smithers/provenance.test.ts`

**Interfaces:**
- Consumes: parsed usage, candidate YAML, explicit provenance paths, executable paths, and private dataset rows.
- Produces: `CloudBudget`, `readCloudBalanceMicroUsd`, `validateFrozenCandidate`, `scanArtifactTreeForSecrets`, and `writeExperimentManifest`.

- [ ] **Step 1: Write failing budget, candidate, and manifest tests**

```ts
it('refuses a new case when its conservative bound exceeds remaining budget', () => {
  const budget = new CloudBudget({ maximumMicroUsd: 5_000_000, caseBoundMicroUsd: 1_000_000 });
  budget.observe([{ requestId: 'r1', actualCloudDebitMicroUsd: 4_200_000 }]);
  expect(() => budget.assertMayStartCase('next')).toThrow('cloud budget admission denied');
});

it('requires the exact target to be frozen to economy with exploration disabled', () => {
  const raw = 'lockfileVersion: 1\npolicies:\n  smithers:\n    routes:\n      key-a: economy\n    adequacy:\n      explore_enabled: false\n';
  expect(validateFrozenCandidate(raw, 'smithers', 'key-a')).toMatchObject({ lockedTier: 'economy' });
  expect(() => validateFrozenCandidate(raw, 'smithers', 'key-b')).toThrow('target request key is not locked to economy');
});

it('hashes exact inputs and rejects secrets from the public manifest', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'smithers-provenance-'));
  const output = path.join(root, 'manifest.json');
  const workflow = path.join(root, 'workflow.tsx');
  await writeFile(workflow, 'export const workflow = true;\n', { mode: 0o600 });
  const manifest = await writeExperimentManifest({
    output,
    inputs: [{ label: 'workflow', path: workflow }],
    commands: [{ label: 'node', executable: process.execPath, args: ['--version'] }],
    dockerImages: [],
    config: { suiteId: 'fixture', routes: ['openai-codex:gpt-5.6-sol'] },
  });
  expect(manifest.inputs.workflow.sha256).toMatch(/^[0-9a-f]{64}$/);
  await expect(readFile(output, 'utf8')).resolves.not.toContain('access_token');
});

it('parses the machine-readable cloud balance without rounding', () => {
  expect(parseCloudBalanceMicroUsd('{"balance_micro_usd":14751690,"pending_micro_usd":0}')).toBe(14_751_690);
});
```

- [ ] **Step 2: Verify red**

Run: `pnpm exec vitest run src/smithers/budget.test.ts src/smithers/cloud.test.ts src/smithers/candidate.test.ts src/smithers/provenance.test.ts`

Expected: FAIL because the modules are absent.

- [ ] **Step 3: Implement a cumulative request-id budget**

```ts
export class CloudBudget {
  readonly maximumMicroUsd: number;
  readonly caseBoundMicroUsd: number;
  #seen = new Map<string, number>();

  constructor(options: { maximumMicroUsd: number; caseBoundMicroUsd: number }) {
    if (!Number.isSafeInteger(options.maximumMicroUsd) || options.maximumMicroUsd < 0) throw new Error('maximum cloud budget must be a non-negative integer');
    if (!Number.isSafeInteger(options.caseBoundMicroUsd) || options.caseBoundMicroUsd < 1) throw new Error('case cloud bound must be a positive integer');
    this.maximumMicroUsd = options.maximumMicroUsd;
    this.caseBoundMicroUsd = options.caseBoundMicroUsd;
  }

  observe(rows: Array<{ requestId: string; actualCloudDebitMicroUsd: number }>): void {
    for (const row of rows) {
      const previous = this.#seen.get(row.requestId);
      if (previous !== undefined && previous !== row.actualCloudDebitMicroUsd) throw new Error(`cloud charge changed for request ${row.requestId}`);
      this.#seen.set(row.requestId, row.actualCloudDebitMicroUsd);
    }
  }

  get spentMicroUsd(): number { return [...this.#seen.values()].reduce((sum, value) => sum + value, 0); }
  assertMayStartCase(caseId: string): void {
    if (this.spentMicroUsd + this.caseBoundMicroUsd > this.maximumMicroUsd) throw new Error(`cloud budget admission denied for ${caseId}`);
  }
}
```

Report `overshootMicroUsd = max(0, spent - maximum)` after each completed case; never erase the completed case's charge.

- [ ] **Step 4: Implement candidate and provenance validation**

Parse YAML with `yaml`, require `policies[policyName].routes[target] === 'economy'`, `adequacy.explore_enabled === false`, and return SHA-256 plus semantic fields. Determinism is established only by the supervisor's two byte-for-byte freeze exports, not by this parser. `writeExperimentManifest` must hash files recursively in lexical relative-path order, run version commands without a shell, capture Docker repo digests through `docker image inspect`, record Node/OS/architecture, and scan serialized public output with `findSecretLiterals` before writing mode `0600`. `scanArtifactTreeForSecrets` must inspect every regular text artifact before any sanitized report is published, fail on OAuth/API-key patterns, and report only file paths and rule names rather than secret values.

Implement `readCloudBalanceMicroUsd(bitrouterBin)` by spawning `[bitrouterBin, 'cloud', 'billing', 'balance', '--json']` without a shell, parsing the integer `balance_micro_usd`, and rejecting non-zero exit status, missing fields, non-integers, and negative values. The supervisor records balance before baseline and after holdout; request-scoped authoritative charges remain the debit source of truth, while the balance delta is the required reconciliation check.

- [ ] **Step 5: Run and commit**

Run: `pnpm exec vitest run src/smithers/budget.test.ts src/smithers/cloud.test.ts src/smithers/candidate.test.ts src/smithers/provenance.test.ts && pnpm typecheck`

Expected: PASS.

```bash
git add src/smithers/budget.ts src/smithers/budget.test.ts src/smithers/cloud.ts src/smithers/cloud.test.ts src/smithers/candidate.ts src/smithers/candidate.test.ts src/smithers/provenance.ts src/smithers/provenance.test.ts
git commit -m "feat(smithers): enforce budget and provenance"
```

### Task 5: CLI configuration for the real MVP

**Files:**
- Modify: `src/commands/optimize.ts`
- Modify: `src/smithers/config.ts`
- Modify: `src/smithers/config.test.ts`
- Modify: `src/smithers/supervisor.ts` (types only in this task)

**Interfaces:**
- Consumes: yargs flags.
- Produces: exact `SmithersOptimizeConfig` fields used by Tasks 2–4 and Task 6.

- [ ] **Step 1: Add failing configuration tests**

```ts
expect(resolveSmithersOptimizeConfig({
  'smithers-workflow': 'examples/workflow.tsx',
  'smithers-cases': 'prepared/evaluation.cases.jsonl',
  'smithers-training-cases': 'prepared/training.cases.jsonl',
  'smithers-private-data': 'prepared/private',
  'smithers-provenance-path': ['examples/workflow.tsx', '/src/smithers/examples/swe-evo/harness/score_instance.py'],
  'bitrouter-config': 'examples/bitrouter.yaml',
  'strong-route': 'openai-codex:gpt-5.6-sol',
  'economy-route': 'bitrouter:moonshotai/kimi-k2.7-code',
  'max-cloud-debit-usd': 5,
  'max-cloud-case-usd': 1,
  'min-evaluation-cases': 4,
  'max-evaluation-cases': 4,
  'max-quality-drop': 0,
} as unknown as Arguments, base)).toMatchObject({
  privateDataSource: '/workspace/prepared/private',
  provenancePaths: ['/workspace/examples/workflow.tsx', '/src/smithers/examples/swe-evo/harness/score_instance.py'],
  cloudBudgetMicroUsd: 5_000_000,
  cloudCaseBoundMicroUsd: 1_000_000,
  minEvaluationCases: 4,
  maxEvaluationCases: 4,
  thresholds: { maxQualityDrop: 0, minCostReduction: 0.2 },
});
```

- [ ] **Step 2: Verify red**

Run: `pnpm exec vitest run src/smithers/config.test.ts`

Expected: FAIL because the new flags are unknown.

- [ ] **Step 3: Add exact flags and defaults**

Add string flags `--smithers-private-data`, `--strong-route`, and `--economy-route`; array flag `--smithers-provenance-path`; numeric flags `--strong-input-usd-per-million`, `--strong-cache-read-usd-per-million`, `--strong-cache-write-usd-per-million`, `--strong-output-usd-per-million`, `--max-cloud-debit-usd`, and `--max-cloud-case-usd`.

Use defaults:

```ts
const DEFAULT_STRONG_ROUTE = 'openai-codex:gpt-5.6-sol';
const DEFAULT_ECONOMY_ROUTE = 'bitrouter:moonshotai/kimi-k2.7-code';
const DEFAULT_STRONG_RATES = { uncachedInput: 5, cacheRead: 0.5, cacheWrite: 5, output: 30 };
```

Parse USD-per-million directly as micro-USD/token, reject negative/non-finite values, convert budget dollars to safe integer micro-USD, and include every new flag in the Smithers-mode detection list.

- [ ] **Step 4: Run and commit**

Run: `pnpm exec vitest run src/smithers/config.test.ts && pnpm typecheck`

Expected: PASS.

```bash
git add src/commands/optimize.ts src/smithers/config.ts src/smithers/config.test.ts src/smithers/supervisor.ts
git commit -m "feat(smithers): configure online E2E"
```

### Task 6: Sequential per-case supervisor, learning, and reports

**Files:**
- Modify: `src/smithers/supervisor.ts`
- Modify: `src/smithers/supervisor.test.ts`
- Create: `src/smithers/markdown.ts`
- Create: `src/smithers/markdown.test.ts`
- Modify: `src/smithers/reward.e2e.test.ts`
- Create: `test/fixtures/smithers-reward/evaluation-cases.jsonl`
- Create: `test/fixtures/smithers-reward/training-cases.jsonl`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: schema-v2 `SmithersOptimizationReport`, JSON and Markdown reports, manifest, candidate YAML, per-case evidence, budget state, and a complete `SmithersOptimizeResult`.

- [ ] **Step 1: Write failing orchestration tests**

Add assertions that the supervisor:

```ts
const fakeSmithersInvocations: Array<{ phase: 'baseline' | 'training' | 'holdout'; args: string[]; caseLines: number }> = [];
// In the fake Smithers executable, append one record after reading the value
// following `--cases`; count only non-empty JSONL lines.
expect(fakeSmithersInvocations.every((call) => call.caseLines === 1)).toBe(true);
expect(fakeSmithersInvocations.filter((call) => call.phase === 'baseline')).toHaveLength(4);
expect(fakeSmithersInvocations.filter((call) => call.phase === 'training')).toHaveLength(3);
expect(fakeSmithersInvocations.filter((call) => call.phase === 'holdout')).toHaveLength(4);
expect(fakeSmithersInvocations.every((call) => call.args.includes('--root'))).toBe(true);
expect(result.report.explorationTargetSelection.strategy).toBe('normalized_spend');
expect(result.report.candidatePolicy.lockedTier).toBe('economy');
expect(result.report.budget.maximumMicroUsd).toBe(5_000_000);
expect(result.report.baseline.normalizedCostPerSuccessMicroUsd).toBeGreaterThan(0);
await expect(readFile(result.artifacts.find((file) => file.endsWith('.md'))!, 'utf8')).resolves.toContain('Normalized cost per success');
```

Update the fake-provider E2E to four evaluation cases and three disjoint training cases while preserving deterministic 90% fixture savings and byte-identical candidate assertions.

- [ ] **Step 2: Verify red**

Run: `pnpm exec vitest run src/smithers/supervisor.test.ts src/smithers/markdown.test.ts`

Expected: FAIL because phases still invoke one multi-case eval and reports are schema v1.

- [ ] **Step 3: Refactor `runPhase` around one daemon and sequential case shards**

The phase algorithm must be exactly:

```ts
start daemon;
for (const shard of shards) {
  budget.assertMayStartCase(shard.caseId);
  const caseRoot = await prepareCaseRoot(workspace, shard.caseId);
  run smithers eval with ['--cases', shard.path, '--root', caseRoot, '--run-label', `${runLabel}-${ordinal}`];
  parse and retain the one-case report;
  export cumulative usage;
  budget.observe(authoritative economy-only request charges from cumulative usage);
}
stop daemon in finally;
combine one-case reports;
write combined report JSON;
export final usage and validate one strict phase evidence bundle;
```

Set `SWEEVO_WORKROOT=workspace.publicRoot` and `BITROUTER_SWEEVO_PRIVATE_DIR=workspace.privateRoot` in the Smithers environment. Keep one benchmark run id per phase so the combined trace/decision/usage/outcome bundle remains joinable.

- [ ] **Step 4: Integrate learning and acceptance**

Use `selectCostWeightedExplorationTarget` after baseline. Run exactly one three-case training phase with the exact target header. Apply terminal reward only after the full training phase evidence bundle validates. Freeze twice, require identical bytes/digest, and call `validateFrozenCandidate` before holdout. Holdout uses the frozen policy with learning disabled and cannot apply reward feedback.

Build schema-v2 report fields for provider/model ids, normalized/actual cost, tokens, request counts, provider share, target-key spend, budget, provenance, pre/post Cloud balance reconciliation, candidate lock, quality gates, and caveats. Generate deterministic Markdown through `renderSmithersOptimizationMarkdown(report)`. Before returning artifacts, call `scanArtifactTreeForSecrets` across the complete output tree. Candidate `deterministic: true` is set only after both freeze byte buffers and their SHA-256 values match.

- [ ] **Step 5: Run focused, fake E2E, typecheck, and commit**

Run: `pnpm exec vitest run src/smithers`

Expected: unit tests PASS.

Run: `BITROUTER_E2E_BIN=/Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter pnpm exec vitest run src/smithers/reward.e2e.test.ts`

Expected: PASS with 4/4 baseline, 3 training cases, 4/4 holdout, deterministic economy lock, and 90% fixture savings.

```bash
git add src/smithers/supervisor.ts src/smithers/supervisor.test.ts src/smithers/markdown.ts src/smithers/markdown.test.ts src/smithers/reward.e2e.test.ts test/fixtures/smithers-reward/evaluation-cases.jsonl test/fixtures/smithers-reward/training-cases.jsonl
git commit -m "feat(smithers): supervise cases online"
```

### Task 7: Real SWE-EVO adapter and deterministic dataset preparation

**Files:**
- Create: `examples/smithers-swe-evo/prepare-dataset.ts`
- Create: `examples/smithers-swe-evo/prepare-dataset.test.ts`
- Create: `examples/smithers-swe-evo/harness.ts`
- Create: `examples/smithers-swe-evo/workflow.tsx`
- Create: `examples/smithers-swe-evo/verify-gold.ts`
- Create: `examples/smithers-swe-evo/smoke-models.ts`
- Create: `examples/smithers-swe-evo/bitrouter.yaml`
- Create: `examples/smithers-swe-evo/policy-lock.yaml`
- Create: `examples/smithers-swe-evo/README.md`
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Modify: `tsconfig.json`

**Interfaces:**
- Consumes: public Hugging Face SWE-EVO rows, pinned Smithers source root, `@bitrouter/agent/smithers`, and Task 6 environment variables.
- Produces: prepared private rows/gold patches, leak-free training/evaluation cases, gold-verification output, and the real Smithers workflow.

- [ ] **Step 1: Write failing deterministic split and leak tests**

```ts
it('materializes the precommitted 3/4 split without hidden fields', async () => {
  const out = await mkdtemp(path.join(tmpdir(), 'sweevo-data-'));
  const result = await prepareDataset(sevenFixtureRows(), out);
  expect(result.trainingIds).toEqual([
    'iterative__dvc_2.21.1_2.21.2',
    'iterative__dvc_0.92.0_0.92.1',
    'iterative__dvc_0.30.0_0.30.1',
  ]);
  expect(result.evaluationIds).toEqual([
    'iterative__dvc_1.0.0b6_1.0.0',
    'iterative__dvc_1.11.12_1.11.13',
    'iterative__dvc_0.91.2_0.91.3',
    'iterative__dvc_1.6.3_1.6.4',
  ]);
  const publicCases = await readFile(path.join(out, 'evaluation.cases.jsonl'), 'utf8');
  expect(publicCases).not.toContain('test_patch');
  expect(publicCases).not.toContain('FAIL_TO_PASS');
  expect(publicCases).not.toContain('PASS_TO_PASS');
  expect(publicCases).not.toContain('"patch"');
  expect(publicCases).toContain('"resolved":1');
});
```

- [ ] **Step 2: Verify red**

Run: `pnpm exec vitest run examples/smithers-swe-evo/prepare-dataset.test.ts`

Expected: FAIL because the example does not exist.

- [ ] **Step 3: Implement dataset preparation**

Use the exact seed from the design, require exactly the seven curated ids, verify unique ids, and assert the computed sorted split equals the precommitted lists before writing. Private rows retain hidden metadata under `private/instances`; gold diffs go under `private/gold`. Public case input removes `patch`, `test_patch`, `FAIL_TO_PASS`, and `PASS_TO_PASS`, and uses:

```ts
expected: {
  status: 'finished',
  outputContains: {
    resolved: 1,
    all_p2p_pass: true,
    candidate_applied: true,
    testpatch_applied: true,
    timed_out: false,
  },
}
```

- [ ] **Step 4: Implement the adapter and workflow**

Add AI SDK as a direct development dependency before importing its stop condition:

Run: `pnpm add --save-dev ai@^7.0.34`

Expected: `package.json` contains direct `ai` dev dependency and the lockfile retains Smithers-compatible AI SDK 7.

`harness.ts` dynamically imports the pinned official `examples/swe-evo/workflow/harness.ts` and `prompts.ts` from `BITROUTER_SMITHERS_ROOT`. It calls official `prepareRepo` and `captureDiff`, loads the full instance only from `BITROUTER_SWEEVO_PRIVATE_DIR/instances`, and calls official `scoreCandidate(fullInstance, patch, timeout)`. It must never call the official `loadInstance`, whose fixed path points into the Smithers checkout.

The workflow uses:

```tsx
const agent = createBitRouterSmithersAgent({
  workflowId: 'swe-evo-bitrouter',
  model: '@smithers',
  agentOptions: {
    tools,
    stopWhen: stepCountIs(40),
    maxOutputTokens: 8192,
  },
});
```

Build `prepare → implement → diff → score` as a `Sequence`, designate `{ output: outputs.score }`, and use integer-safe score fields matching the official workflow. Smithers runs one case with `--root` equal to that case's prepared repo, so all built-in tools are rooted there and network remains disabled.

`smoke-models.ts` starts an isolated daemon through `bitrouter start --config`, waits for `/health`, snapshots `cloud billing balance --json`, and sends two sequential `POST /v1/chat/completions` requests with exact model ids, prompt `Reply with only OK.`, `max_tokens: 16`, and explicit `X-BitRouter-Workflow-Id: swe-evo-provider-smoke`. It always stops the daemon in `finally`, exports request-scoped metering, validates it through `summarizeUsage`, snapshots the ending balance, runs the reconciliation check, secret-scans its output directory, and writes a sanitized JSON summary. It accepts `--bitrouter-bin`, `--config`, and `--out`; no credential value may be read or printed by the script.

- [ ] **Step 5: Add real provider and policy config**

`bitrouter.yaml` explicitly enables `openai-codex` and `bitrouter`, binds preset `smithers` to policy `smithers`, and keeps credentials out of YAML. `policy-lock.yaml` uses:

```yaml
lockfileVersion: 1
policies:
  smithers:
    key_strategy: workflow_state
    tiers:
      strong: openai-codex:gpt-5.6-sol
      economy: bitrouter:moonshotai/kimi-k2.7-code
    routes: {}
    default_tier: strong
    tool_use_tier: strong
    tool_safe_tiers: [strong, economy]
    adequacy:
      enabled: true
      escalation_tier: strong
      escalation_threshold: 1
      explore_enabled: true
      explore_tier: economy
      explore_interval: 1
      explore_threshold: 2
      min_semantic_successes_for_lock: 2
      explore_opening: false
      min_semantic_successes_for_opening: 2
```

- [ ] **Step 6: Run tests, typecheck, and commit**

Extend `tsconfig.json` to `include: ["src", "bin.ts", "scripts", "examples"]` so the adapter and smoke script are typechecked.

Run: `pnpm exec vitest run examples/smithers-swe-evo/prepare-dataset.test.ts && pnpm typecheck`

Expected: PASS.

```bash
git add examples/smithers-swe-evo package.json pnpm-lock.yaml tsconfig.json
git commit -m "feat(examples): add real SWE-EVO workflow"
```

### Task 8: Offline verification and gold fairness gate

**Files:**
- Modify: `examples/smithers-swe-evo/README.md` only if commands differ from observed behavior.

**Interfaces:**
- Consumes: Tasks 1–7 and the pinned Smithers checkout.
- Produces: green unit/build/fake E2E evidence, prepared dataset hashes, and 7/7 official gold scores.

- [ ] **Step 1: Install exact dependencies and run static checks**

Run: `pnpm install --frozen-lockfile`

Expected: lockfile unchanged.

Run: `pnpm typecheck && pnpm lint && pnpm build && pnpm test`

Expected: all commands exit 0.

- [ ] **Step 2: Run deterministic fake-provider E2E**

Run: `BITROUTER_E2E_BIN=/Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter pnpm test:e2e`

Expected: reward E2E passes with exact economy lock and deterministic YAML.

- [ ] **Step 3: Prepare the official seven-row dataset outside the Smithers checkout**

Run: `pnpm exec tsx examples/smithers-swe-evo/prepare-dataset.ts --out .local/smithers-swe-evo`

Expected: writes three training cases, four evaluation cases, seven private rows, seven gold patches, and a hash manifest; no public case contains hidden fields.

- [ ] **Step 4: Run all seven official gold checks**

Run: `BITROUTER_SMITHERS_ROOT=/Users/archer/code/bitrouter/bitrouter-ws/repos/smithers pnpm exec tsx examples/smithers-swe-evo/verify-gold.ts --data .local/smithers-swe-evo/private`

Expected: `7/7 reproduced`, every row `resolved=1`, every F2P/P2P target passed, no timeout. Record Docker repo digests in the dataset manifest.

- [ ] **Step 5: Verify no source checkout mutation**

Run: `git -C /Users/archer/code/bitrouter/bitrouter-ws/repos/smithers status --short`

Expected: only the pre-existing `examples/defending-code/targets/card-parser/*` deletions are present; no SWE-EVO data or source changes were added.

### Task 9: Real provider route preflight and bounded smoke

**Files:**
- Use: `examples/smithers-swe-evo/smoke-models.ts` from Task 7.
- No additional source changes unless a verified defect is found; any defect starts a new failing test in the owning task before implementation.

**Interfaces:**
- Consumes: real provider config, host OAuth stores, current Cloud balance, and BitRouter alpha.27 binary.
- Produces: route/model resolution evidence and one authoritative tiny request for each model below the $1 pilot checkpoint.

- [ ] **Step 1: Validate config and routes without inference**

Run:

```bash
/Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter config validate -c examples/smithers-swe-evo/bitrouter.yaml
/Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter route -c examples/smithers-swe-evo/bitrouter.yaml openai-codex:gpt-5.6-sol
/Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter route -c examples/smithers-swe-evo/bitrouter.yaml bitrouter:moonshotai/kimi-k2.7-code
```

Expected: exact provider/model ids, Responses-compatible Codex route, and hosted Kimi route; no fallback provider.

- [ ] **Step 2: Capture balance and run one bounded request per exact provider route**

Run:

```bash
pnpm exec tsx examples/smithers-swe-evo/smoke-models.ts \
  --bitrouter-bin /Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter \
  --config examples/smithers-swe-evo/bitrouter.yaml \
  --out .local/smithers-swe-evo/provider-smoke
```

Expected: the script starts and stops its isolated daemon, both responses contain exactly `OK`, the two usage rows have the exact provider/model pairs, actual Cloud debit remains below $1, and only the Kimi request contributes actual debit. Strong usage must carry provider token counts; any local computed price for the Codex route is ignored as cash and normalized with the declared table.

- [ ] **Step 3: Reconcile request-scoped charge and wallet delta**

Inspect `.local/smithers-swe-evo/provider-smoke/summary.json`. Require the authoritative Kimi receipt/request id and the request-scoped debit to be internally exact. Compare pre/post `balance_micro_usd`; if concurrent account traffic makes the wallet delta differ, record the mismatch and rerun the isolated smoke in a quiet window before the full experiment. The request-scoped receipt remains the cost source of truth; the wallet delta is only reconciliation evidence.

### Task 10: Complete 4/3/4 online experiment and measurement

**Files:**
- Create: `docs/experiments/2026-07-23-smithers-swe-evo-gpt56-kimi-k27.md` from sanitized results.
- Do not commit `.local/` private data, raw traces, OAuth material, or unsanitized artifacts.

**Interfaces:**
- Consumes: every previous task.
- Produces: real candidate YAML, raw private evidence directory, sanitized JSON/Markdown report, and a repository experiment summary.

- [ ] **Step 1: Run the complete experiment**

Run:

```bash
BITROUTER_SMITHERS_ROOT=/Users/archer/code/bitrouter/bitrouter-ws/repos/smithers \
SMITHERS_AUTO_MAX_CONCURRENCY_CEILING=1 \
SWEEVO_AGENT_TIMEOUT_MS=1800000 \
SWEEVO_SCORE_TIMEOUT_S=1800 \
node dist/bin.js optimize \
  --smithers-workflow examples/smithers-swe-evo/workflow.tsx \
  --smithers-cases .local/smithers-swe-evo/evaluation.cases.jsonl \
  --smithers-training-cases .local/smithers-swe-evo/training.cases.jsonl \
  --smithers-private-data .local/smithers-swe-evo/private \
  --smithers-suite swe-evo-dvc-gpt56-kimi-k27-v1 \
  --smithers-bin node_modules/.bin/smithers \
  --bitrouter-config examples/smithers-swe-evo/bitrouter.yaml \
  --bitrouter-bin /Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter \
  --smithers-provenance-path /Users/archer/code/bitrouter/bitrouter-ws/repos/smithers/examples/swe-evo/workflow/harness.ts \
  --smithers-provenance-path /Users/archer/code/bitrouter/bitrouter-ws/repos/smithers/examples/swe-evo/workflow/prompts.ts \
  --smithers-provenance-path /Users/archer/code/bitrouter/bitrouter-ws/repos/smithers/examples/swe-evo/harness/score_instance.py \
  --smithers-provenance-path /Users/archer/code/bitrouter/bitrouter-ws/repos/smithers/examples/swe-evo/harness/parsers.py \
  --max-training-episodes 1 \
  --min-evaluation-cases 4 \
  --max-evaluation-cases 4 \
  --max-quality-drop 0 \
  --min-cost-reduction 0.2 \
  --max-cloud-debit-usd 5 \
  --max-cloud-case-usd 1 \
  --process-timeout-ms 4000000 \
  --out-dir .local/sweevo-online-20260723 \
  --yes
```

Expected: four baseline cases, three training cases, two byte-identical freeze exports, and the same four holdout cases. A rejected candidate is a valid experiment result, but the goal remains incomplete until the evidence and measurement are reported honestly.

- [ ] **Step 2: Audit every acceptance gate**

Verify exact model/provider ids, 4/3/4 identities, no extra holdout failure, two distinct positive semantic successes, target economy lock, complete one-to-one evidence joins, authoritative Kimi charges, complete strong usage, at least 20% normalized savings, budget compliance, candidate byte identity, source immutability, Docker/source hashes, and secret scan.

- [ ] **Step 3: Write the sanitized experiment report**

The committed report must state baseline/holdout pass counts, normalized cost per success, actual Cloud debit, tokens by bucket, retries, provider request/offload share, selected key and spend, training reward per case, candidate hash, every gate, sample-size caveat, and whether the result was accepted/rejected/inconclusive. It must explicitly say that normalized savings are not a reduction in the Codex subscription cash payment.

- [ ] **Step 4: Commit the sanitized report**

```bash
git add docs/experiments/2026-07-23-smithers-swe-evo-gpt56-kimi-k27.md
git commit -m "docs: report real SWE-EVO optimization"
```

### Task 11: Final verification, review, and PR update

**Files:**
- Modify: `docs/smithers-reward-optimizer.md`
- Modify: `README.md` if the public CLI surface changed.

**Interfaces:**
- Consumes: completed code and experiment artifacts.
- Produces: final green verification and updated bitrouter-agent PR branch.

- [ ] **Step 1: Update user documentation with exact semantics**

Document the subscription-normalized KPI, request-scoped cloud debit, one-key supervision, per-case budget boundary, SWE-EVO command, and the fact that online results vary while frozen YAML is deterministic.

- [ ] **Step 2: Run the full verification matrix from a clean dependency state**

Run: `pnpm typecheck && pnpm lint && pnpm build && pnpm test`

Expected: exit 0.

Run: `BITROUTER_E2E_BIN=/Users/archer/code/bitrouter/bitrouter-ws/.codex-tmp/worktrees/smithers-policy-optimizer/target/debug/bitrouter pnpm test:e2e`

Expected: exit 0.

Run: `git diff --check && git status --short --branch`

Expected: no unstaged implementation changes and no whitespace errors.

- [ ] **Step 3: Perform completion audit against the approved spec**

Open the spec and map every objective, provider, workflow, reward, learning, budget, provenance, artifact, and acceptance requirement to a current file plus a current command/result. Treat missing evidence as incomplete.

- [ ] **Step 4: Commit final documentation**

```bash
git add README.md docs/smithers-reward-optimizer.md
git commit -m "docs: document online reward optimization"
```

- [ ] **Step 5: Push and update the existing draft PR**

Run: `git push origin codex/smithers-reward-optimizer`

Expected: branch update succeeds. Update the draft PR description with the real E2E result, normalized-vs-cash caveat, commands, candidate hash, and links to the committed spec/plan/report. Keep the PR draft if any real acceptance gate remains unresolved.

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-07-23-smithers-swe-evo-online-e2e.md`. Two execution options:

1. **Subagent-Driven** — dispatch a fresh subagent per task with review between tasks.
2. **Inline Execution** — execute tasks in this session with `superpowers:executing-plans`, batch execution, and checkpoints.

Because this thread currently forbids unrequested subagent dispatch and the user asked to resume the existing goal, Inline Execution is the default unless the user explicitly chooses Subagent-Driven.
