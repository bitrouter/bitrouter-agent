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

> Status: in development. See [`SPEC.md`](SPEC.md) for the v1 build plan.

## Usage

```bash
npx @bitrouter/agent            # analyze + generate all three artifacts
npx @bitrouter/agent audit      # audit + estimate only (no policy file)
npx @bitrouter/agent estimate   # estimate only (.bitrouter/analysis.json)
```

Flags: `--out-dir <dir>`, `--model <id>`, `--target <local|cloud>`, `--offline`,
`--yes`, `--debug`.

By default the analysis is done by a pi agent routed through BitRouter (with a
consent prompt before any code is sent). Pass `--offline` — or if the router is
unreachable, the tool falls back automatically — to run a fully local static
analysis instead: nothing leaves your machine, and no LLM is required.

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
