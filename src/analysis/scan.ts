import fg from 'fast-glob';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { snapshot } from '../pricing/index';

export type CallClass = 'routine' | 'complex';

export interface ModelUsage {
  /** Model id as written in source, e.g. `gpt-4o-mini`. */
  bareId: string;
  /** Resolved registry id, e.g. `openai/gpt-4o-mini`, when one matches. */
  registryId?: string;
  provider?: string;
  /** `relpath:line` locations. */
  callSites: string[];
  callClass: CallClass;
  /** Fraction of this model's calls estimated to be routine (0..1). */
  routineShare: number;
}

export interface ScanResult {
  models: ModelUsage[];
}

const MODEL_RE =
  /\b(gpt-[a-z0-9.-]+|o[1-4](?:-[a-z0-9.-]+)?|claude-[a-z0-9.-]+|gemini-[a-z0-9.-]+|deepseek-[a-z0-9.-]+|qwen[a-z0-9.-]*|glm-[a-z0-9.-]+|grok-[a-z0-9.-]+|kimi-[a-z0-9.-]+|llama-[a-z0-9.-]+|mistral-[a-z0-9.-]+|mixtral-[a-z0-9.-]+)\b/gi;
const ROUTINE_ID = /(mini|flash|haiku|small|lite|nano|-8b|-3b|-1b|tiny|air)/i;
const ROUTINE_CTX =
  /(summar|format|extract|classif|embed|title|rewrite|translat|caption|\btag\b|label|parse|clean|categor)/i;

const IGNORE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/.git/**',
  '**/.venv/**',
  '**/venv/**',
  '**/__pycache__/**',
  '**/*.min.js',
  '**/*.map',
];
const SRC_GLOB = ['**/*.{ts,tsx,js,jsx,mjs,cjs,py,rb,go,java,php,rs}'];

const norm = (s: string): string => s.toLowerCase().replace(/[._-]/g, '');

function resolveRegistryId(bare: string): {
  registryId?: string;
  provider?: string;
} {
  const b = norm(bare);
  for (const id of Object.keys(snapshot.models)) {
    const modelPart = id.split('/').slice(1).join('/');
    if (norm(modelPart) === b) {
      return { registryId: id, provider: snapshot.models[id].provider };
    }
  }
  for (const id of Object.keys(snapshot.models)) {
    if (norm(id).includes(b)) {
      return { registryId: id, provider: snapshot.models[id].provider };
    }
  }
  return {};
}

/**
 * Deterministic, read-only scan for LLM model ids and their call-sites. Grounds
 * both the offline path (which builds artifacts directly from this) and the LLM
 * path (seeded into the prompt). Never writes anything.
 */
export async function staticScan(installDir: string): Promise<ScanResult> {
  const files = await fg(SRC_GLOB, {
    cwd: installDir,
    ignore: IGNORE,
    deep: 8,
    onlyFiles: true,
    suppressErrors: true,
  });
  const byId = new Map<string, ModelUsage>();

  for (const rel of files) {
    let text: string;
    try {
      text = await readFile(path.join(installDir, rel), 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      MODEL_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = MODEL_RE.exec(line)) !== null) {
        const bare = m[1];
        const key = bare.toLowerCase();
        const site = `${rel}:${i + 1}`;
        let usage = byId.get(key);
        if (!usage) {
          const { registryId, provider } = resolveRegistryId(bare);
          const routine = ROUTINE_ID.test(bare) || ROUTINE_CTX.test(line);
          usage = {
            bareId: bare,
            registryId,
            provider,
            callSites: [],
            callClass: routine ? 'routine' : 'complex',
            routineShare: routine ? 0.8 : 0.3,
          };
          byId.set(key, usage);
        }
        if (!usage.callSites.includes(site)) usage.callSites.push(site);
        if (ROUTINE_CTX.test(line) && usage.callClass === 'complex') {
          usage.callClass = 'routine';
          usage.routineShare = 0.8;
        }
      }
    }
  }

  return { models: [...byId.values()] };
}
