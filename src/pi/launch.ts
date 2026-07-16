#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { resolveAgentDir, resolvePiCli } from './launch-lib';

/**
 * `bitrouter` launcher — boots the pi host with the BitRouter extension
 * preloaded and its config relocated to `~/.bitrouter`, so users run
 * `bitrouter` (never `pi`) and get a BitRouter-branded session. All extra args
 * are forwarded to pi.
 */
const here = path.dirname(fileURLToPath(import.meta.url)); // dist/pi
const extension = path.join(here, 'extension.js');
// pi only exposes an ESM ("import") export condition, so resolve via
// import.meta.resolve rather than createRequire (which would 404 on "require").
const piCli = resolvePiCli((id) => fileURLToPath(import.meta.resolve(id)));

const child = spawn(
  process.execPath,
  [piCli, '-e', extension, ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    env: { ...process.env, PI_CODING_AGENT_DIR: resolveAgentDir() },
  },
);

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
