# bitrouter-agent

A CLI wizard that analyzes your **agentic** codebase and helps you adopt
[BitRouter](https://bitrouter.ai) to cut LLM cost. It reads your code
(read-only), then produces three artifacts:

- **`bitrouter.yaml`** — an MVP routing policy to try with BitRouter.
- **`bitrouter-audit.md`** — an audit of your LLM usage + a savings estimate.
- **`.bitrouter/analysis.json`** — the machine-readable analysis.

It is built on the [pi coding-agent SDK](https://pi.dev) and routes its own LLM
calls through BitRouter. It **never modifies your source** — it only writes the
artifacts above.

Once you've adopted BitRouter and it has metered some real traffic, the tool
**upgrades from a cold-start rate card to observed dollars** (see
[Optimizer](#optimizer-observed) below).

> Status: in development. See [`SPEC.md`](SPEC.md) for the v1 build plan.

## Usage

```bash
npx @bitrouter/agent            # analyze + generate all three artifacts
npx @bitrouter/agent audit      # audit + estimate only (no policy file)
npx @bitrouter/agent estimate   # estimate only (.bitrouter/analysis.json)
npx @bitrouter/agent optimize   # tighten the policy from real metered traffic
```

Flags: `--out-dir <dir>`, `--model <id>`, `--target <local|cloud>`, `--offline`,
`--yes`, `--debug`, plus observed-mode flags `--db <path|url>`, `--since <days>`,
`--min-requests <n>`.

By default the analysis is done by a pi agent routed through BitRouter (with a
consent prompt before any code is sent). Pass `--offline` — or if the router is
unreachable, the tool falls back automatically — to run a fully local static
analysis instead: nothing leaves your machine, and no LLM is required.

### Optimizer (observed)

Cold-start numbers are a rate-card scenario, not a bill — with no traffic there
are no real dollars. Once BitRouter is running as your gateway it meters every
request into a local `bitrouter.db`. The optimizer reads that DB (read-only) and
upgrades the estimate to **observed spend**:

- **`bitrouter-optimizer.md`** — real $ spent per model/provider, the rate you
  actually paid ($/Mtok), error rates, and a projected monthly saving.
- **`bitrouter.optimized.yaml`** — a **proposed** tightened policy, written to a
  *new* file (your own `bitrouter.yaml` is never touched).
- the `observed` block merged into `.bitrouter/analysis.json`.

```bash
npx @bitrouter/agent optimize            # read bitrouter.db, propose a tighter policy
npx @bitrouter/agent optimize --since 7  # use only the last 7 days of traffic
```

`optimize` uses the model (via BitRouter) to draft the policy diff, with a
deterministic offline fallback. The numbers are always computed locally. `init`
also performs this upgrade **silently** when it finds a populated `bitrouter.db`
— it "just knows" you have traffic. When there isn't enough yet, both degrade to
the cold-start rate card and tell you why.

Reading the metering DB uses Node's built-in `node:sqlite`. It works out of the
box on Node ≥ 24; on Node 22–23 run with `--experimental-sqlite` (otherwise the
optimizer cleanly falls back to the cold-start rate card).

### Targets

- `local` (default) — routes through a BitRouter daemon at
  `http://127.0.0.1:4356`. Run `bitrouter start` first.
- `cloud` — routes through BitRouter Cloud. Run `bitrouter auth login` first.

## Development

```bash
pnpm install
pnpm build        # bundle to dist/
pnpm typecheck
pnpm lint
pnpm test
```

## License

Apache-2.0
