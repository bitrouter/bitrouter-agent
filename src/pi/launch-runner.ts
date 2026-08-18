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
import { resolvePackageRoot } from '../package-meta';

/**
 * Boot the pi host as a BitRouter-branded, read-only chat session: the provider
 * extension (`@bitrouter/pi`) and the agent's own extension preloaded, config
 * relocated to `~/.bitrouter/agent`, and the appliance lock applied. Extra args
 * are forwarded to pi verbatim.
 *
 * This used to be a second `bitrouter` bin. That name collides head-on with the
 * router's own npm package and Homebrew binary — and because npm prepends the
 * npx bin directory to PATH, it shadowed the very binary the wizard shells out
 * to for config validation. It is now `bitrouter-agent chat`.
 */
export function runLauncher(forwardArgs: string[], fromUrl: string): void {
  const packageRoot = resolvePackageRoot(fromUrl);
  const agentExtension = path.join(packageRoot, 'dist', 'pi', 'extension.js');
  // pi only exposes an ESM ("import") export condition, so resolve via
  // import.meta.resolve rather than createRequire (which would 404 on "require").
  const resolve = (id: string): string =>
    fileURLToPath(import.meta.resolve(id));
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
      forwardArgs,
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
}
