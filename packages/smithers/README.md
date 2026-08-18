# @bitrouter/smithers

The Smithers reward-optimizer research subsystem, split out of `@bitrouter/agent`
in Phase 4 of `docs/plans/npx-self-serve.md`.

It lived in the wizard's package until it was 70% of a 538 MB / 327-package
install and the sole source of native gyp modules in the tree — carried by every
`npx @bitrouter/agent` user who will never run an evolutionary experiment.

The dependency now points one way: this package depends on `@bitrouter/agent`
(for `RunConfig` and `findSecretLiterals`); the wizard does not depend on this.

## Layout

| Path | Was |
| --- | --- |
| `src/` | `src/smithers/` |
| `examples/swe-evo/` | `examples/swe-evo/` |
| `test/fixtures/smithers-reward/` | `test/fixtures/smithers-reward/` |
| `docs/smithers-reward-optimizer.md` | `docs/smithers-reward-optimizer.md` |

## Running it

Not part of the root install — install here:

```bash
pnpm install          # from packages/smithers
pnpm typecheck
pnpm test
```
