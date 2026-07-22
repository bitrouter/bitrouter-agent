import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'yaml';

export interface SmithersWorkspaceOptions {
  sourceConfig: string;
  policySource?: string;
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
}

function mapping(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be a YAML mapping`);
  }
  return value as Record<string, unknown>;
}

function resolveConfiguredPolicy(
  sourceConfig: string,
  config: Record<string, unknown>,
): string {
  const policy = config.policy;
  if (policy !== undefined) {
    const configured = mapping(policy, 'policy').path;
    if (configured !== undefined) {
      if (typeof configured !== 'string' || !configured.trim()) {
        throw new Error('policy.path must be a non-empty string');
      }
      return path.resolve(path.dirname(sourceConfig), configured);
    }
  }
  return path.join(path.dirname(sourceConfig), 'policy-lock.yaml');
}

export async function prepareSmithersWorkspace(
  options: SmithersWorkspaceOptions,
): Promise<SmithersWorkspace> {
  if (
    !Number.isInteger(options.port) ||
    options.port < 1 ||
    options.port > 65535
  ) {
    throw new Error('port must be an integer between 1 and 65535');
  }
  const sourceConfig = path.resolve(options.sourceConfig);
  const directory = path.resolve(options.directory);
  const configRaw = await readFile(sourceConfig, 'utf8');
  const config = mapping(parse(configRaw), 'bitrouter config');
  const sourcePolicy = path.resolve(
    options.policySource ?? resolveConfiguredPolicy(sourceConfig, config),
  );
  let policyRaw = await readFile(sourcePolicy, 'utf8');

  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const configPath = path.join(directory, 'bitrouter.yaml');
  const policyPath = path.join(directory, 'policy-lock.yaml');
  const databasePath = path.join(directory, 'bitrouter.db');
  const localSocket = path.join(directory, 'bitrouter.sock');
  const controlSocket =
    Buffer.byteLength(localSocket) < 96
      ? localSocket
      : path.join(
          tmpdir(),
          `br-smithers-${createHash('sha256').update(directory).digest('hex').slice(0, 16)}.sock`,
        );
  const server =
    config.server === undefined ? {} : mapping(config.server, 'server');
  config.server = {
    ...server,
    listen: `127.0.0.1:${options.port}`,
    control_socket: controlSocket,
  };
  config.database = { url: `sqlite://${databasePath}` };
  config.policy = { path: policyPath, writeback: 'locked' };

  if (options.exploreEnabled !== undefined) {
    const policy = mapping(parse(policyRaw), 'policy lock');
    const policies = mapping(policy.policies, 'policy lock policies');
    for (const [name, value] of Object.entries(policies)) {
      const definition = mapping(value, `policy lock policies.${name}`);
      if (definition.adequacy === undefined) continue;
      const adequacy = mapping(
        definition.adequacy,
        `policy lock policies.${name}.adequacy`,
      );
      definition.adequacy = {
        ...adequacy,
        explore_enabled: options.exploreEnabled,
      };
    }
    policyRaw = stringify(policy, { lineWidth: 0 });
  }

  await writeFile(configPath, stringify(config, { lineWidth: 0 }), {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(configPath, 0o600);
  await writeFile(policyPath, policyRaw, { encoding: 'utf8', mode: 0o600 });
  await chmod(policyPath, 0o600);
  return {
    directory,
    configPath,
    policyPath,
    databasePath,
    baseUrl: `http://127.0.0.1:${options.port}/v1`,
  };
}
