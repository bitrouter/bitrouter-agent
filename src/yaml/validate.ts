import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';

const pexec = promisify(execFile);

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  validator: 'bitrouter' | 'structural';
}

/**
 * Validate through the real bitrouter parser when available. Returns `null`
 * when the binary can't validate (absent, or none of the known subcommands are
 * supported by the installed version), so the caller falls back to structural
 * checks.
 *
 * `${VAR}` placeholders are neutralized first: some CLI versions treat an unset
 * env var referenced by the config as a hard error, which would wrongly reject
 * a config whose secrets are (correctly) left as placeholders. We try
 * `config validate` (newer CLI) then `models` (older CLI); both load and parse
 * the config through the real deserializer.
 */
async function validateViaBinary(
  yamlText: string,
): Promise<ValidationResult | null> {
  const neutralized = yamlText.replace(/\$\{[^}]+\}/g, 'placeholder');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'br-agent-'));
  const file = path.join(dir, 'bitrouter.yaml');
  try {
    await writeFile(file, neutralized, 'utf8');
    const forms = [
      ['config', 'validate', '-c', file],
      ['models', '-c', file],
    ];
    for (const args of forms) {
      try {
        await pexec('bitrouter', args);
        return { ok: true, errors: [], validator: 'bitrouter' };
      } catch (e) {
        const err = e as {
          code?: string;
          stderr?: string;
          stdout?: string;
          message?: string;
        };
        if (err.code === 'ENOENT') return null; // no binary on PATH
        const msg = [err.stderr, err.stdout, err.message]
          .filter(Boolean)
          .join('\n');
        // This CLI version doesn't support this subcommand — try the next form.
        if (/unrecognized subcommand|Usage:/i.test(msg)) continue;
        return {
          ok: false,
          errors: [msg.trim() || 'bitrouter rejected the config'],
          validator: 'bitrouter',
        };
      }
    }
    return null; // no supported validate subcommand → structural fallback
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Validate a generated bitrouter.yaml: YAML syntax + minimal structure always,
 * then the real bitrouter parser when the binary supports it.
 */
export async function validateBitrouterYaml(
  yamlText: string,
): Promise<ValidationResult> {
  let doc: unknown;
  try {
    doc = parse(yamlText);
  } catch (e) {
    return {
      ok: false,
      errors: [`YAML syntax error: ${String(e)}`],
      validator: 'structural',
    };
  }
  if (typeof doc !== 'object' || doc === null) {
    return {
      ok: false,
      errors: ['config must be a YAML mapping'],
      validator: 'structural',
    };
  }
  const obj = doc as Record<string, unknown>;
  if (!obj.providers && !obj.models) {
    return {
      ok: false,
      errors: ['config must declare `providers` and/or `models`'],
      validator: 'structural',
    };
  }

  const viaBinary = await validateViaBinary(yamlText);
  return viaBinary ?? { ok: true, errors: [], validator: 'structural' };
}
