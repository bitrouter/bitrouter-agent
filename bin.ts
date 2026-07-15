#!/usr/bin/env node
import { satisfies } from 'semver';

// Keep in sync with `engines.node`. npx does not enforce engines, so this
// preflight is the only guard between an old runtime and a cryptic crash.
const NODE_RANGE = '>=22.22.0';
if (!satisfies(process.version, NODE_RANGE)) {
  console.error(
    `bitrouter-agent requires Node.js ${NODE_RANGE}. You are on ${process.version}.`,
  );
  process.exit(1);
}

// Dynamic import so the heavy module graph is only loaded once the runtime
// check passes (ESM `import` statements would otherwise be hoisted above it).
await import('./src/main');
