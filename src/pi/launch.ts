#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  resolveAgentDir,
  resolvePiCli,
  resolveProviderExtension,
  buildLaunchArgs,
} from './launch-lib';
import { APPLIANCE_SYSTEM_PROMPT } from '../agent/prompts';

/**
 * `bitrouter` launcher — boots the pi host with the BitRouter provider extension
 * (`@bitrouter/pi`) and the agent's own extension preloaded, and its config
 * relocated to `~/.bitrouter`, so users run `bitrouter` (never `pi`) and get a
 * BitRouter-branded session already routed through BitRouter. All extra args are
 * forwarded to pi.
 */
const here = path.dirname(fileURLToPath(import.meta.url)); // dist/pi
const packageRoot = path.join(here, '..', '..'); // → repo root (dist/pi → root)
const agentExtension = path.join(here, 'extension.js');
// pi only exposes an ESM ("import") export condition, so resolve via
// import.meta.resolve rather than createRequire (which would 404 on "require").
const resolve = (id: string): string => fileURLToPath(import.meta.resolve(id));
const piCli = resolvePiCli(resolve);
const providerExtension = resolveProviderExtension(resolve, packageRoot);
const agentDir = resolveAgentDir();

const child = spawn(
  process.execPath,
  buildLaunchArgs({
    piCli,
    agentExtension,
    providerExtension,
    packageRoot,
    agentDir,
    forwardArgs: process.argv.slice(2),
    systemPrompt: APPLIANCE_SYSTEM_PROMPT,
  }),
  {
    stdio: 'inherit',
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  },
);

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
