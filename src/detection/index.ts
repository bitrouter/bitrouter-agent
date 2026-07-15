import fs from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';

/** The harness / calling style inferred from a project's dependencies. */
export type Harness =
  | 'openai-sdk'
  | 'anthropic-sdk'
  | 'google-genai-sdk'
  | 'langchain'
  | 'litellm'
  | 'claude-code'
  | 'custom'
  | 'unknown';

export interface DetectionResult {
  installDir: string;
  /** e.g. `['node', 'python']`. */
  languages: string[];
  /** Package/import names of LLM SDKs found in manifests. */
  llmSdks: string[];
  /** Best single guess at the harness, from `HARNESS_PRIORITY`. */
  harness: Harness;
  /** A `bitrouter.yaml` already exists in the repo. */
  hasBitrouterConfig: boolean;
  /** Agent runtime config markers found, e.g. `['.claude']`. */
  agentConfigs: string[];
}

const IGNORE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/.git/**',
  '**/.venv/**',
  '**/venv/**',
  '**/__pycache__/**',
];

/** Node package name → harness. */
const NODE_LLM_SDKS: Record<string, Harness> = {
  openai: 'openai-sdk',
  '@anthropic-ai/sdk': 'anthropic-sdk',
  '@google/genai': 'google-genai-sdk',
  '@google/generative-ai': 'google-genai-sdk',
  langchain: 'langchain',
  '@langchain/core': 'langchain',
  litellm: 'litellm',
};

/** Python distribution name → harness. */
const PYTHON_LLM_SDKS: Record<string, Harness> = {
  openai: 'openai-sdk',
  anthropic: 'anthropic-sdk',
  'google-generativeai': 'google-genai-sdk',
  'google-genai': 'google-genai-sdk',
  langchain: 'langchain',
  litellm: 'litellm',
  'llama-index': 'langchain',
};

/** When several SDKs are present, the harness is the first of these found. */
const HARNESS_PRIORITY: Harness[] = [
  'claude-code',
  'langchain',
  'litellm',
  'openai-sdk',
  'anthropic-sdk',
  'google-genai-sdk',
];

function readFileSafe(p: string): string | undefined {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return undefined;
  }
}

function readJsonSafe(p: string): Record<string, unknown> | undefined {
  const raw = readFileSafe(p);
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function detectNodeSdks(dir: string): { sdks: string[]; harnesses: Harness[] } {
  const pkg = readJsonSafe(path.join(dir, 'package.json'));
  if (!pkg) return { sdks: [], harnesses: [] };
  const deps = {
    ...((pkg.dependencies as Record<string, string>) ?? {}),
    ...((pkg.devDependencies as Record<string, string>) ?? {}),
    ...((pkg.peerDependencies as Record<string, string>) ?? {}),
  };
  const sdks: string[] = [];
  const harnesses: Harness[] = [];
  for (const [name, harness] of Object.entries(NODE_LLM_SDKS)) {
    if (name in deps) {
      sdks.push(name);
      harnesses.push(harness);
    }
  }
  return { sdks, harnesses };
}

function detectPythonSdks(dir: string): {
  sdks: string[];
  harnesses: Harness[];
} {
  const blobs = [
    readFileSafe(path.join(dir, 'requirements.txt')),
    readFileSafe(path.join(dir, 'pyproject.toml')),
    readFileSafe(path.join(dir, 'Pipfile')),
  ]
    .filter((s): s is string => s !== undefined)
    .join('\n')
    .toLowerCase();
  if (!blobs) return { sdks: [], harnesses: [] };
  const sdks: string[] = [];
  const harnesses: Harness[] = [];
  for (const [name, harness] of Object.entries(PYTHON_LLM_SDKS)) {
    // Word-ish boundary so `openai` doesn't match inside another token.
    const re = new RegExp(`(^|[^a-z0-9_-])${name}([^a-z0-9_-]|$)`, 'm');
    if (re.test(blobs)) {
      sdks.push(name);
      harnesses.push(harness);
    }
  }
  return { sdks, harnesses };
}

async function detectLanguages(dir: string): Promise<string[]> {
  const langs = new Set<string>();
  if (fs.existsSync(path.join(dir, 'package.json'))) langs.add('node');
  const py = await fg(
    ['**/*.py', 'requirements.txt', 'pyproject.toml', 'Pipfile'],
    {
      cwd: dir,
      ignore: IGNORE,
      deep: 5,
      onlyFiles: true,
      suppressErrors: true,
    },
  );
  if (py.length) langs.add('python');
  return [...langs];
}

function pickHarness(harnesses: Harness[], agentConfigs: string[]): Harness {
  const all = [...harnesses];
  if (agentConfigs.includes('.claude')) all.push('claude-code');
  for (const h of HARNESS_PRIORITY) if (all.includes(h)) return h;
  return all.length ? 'custom' : 'unknown';
}

/**
 * Host-side, read-only pre-agent scan. Seeds the agent so it doesn't start
 * blind. Never writes anything.
 */
export async function detectStack(
  installDir: string,
): Promise<DetectionResult> {
  const node = detectNodeSdks(installDir);
  const python = detectPythonSdks(installDir);

  const agentConfigs: string[] = [];
  for (const marker of ['.claude', '.codex', '.cursor']) {
    if (fs.existsSync(path.join(installDir, marker))) agentConfigs.push(marker);
  }

  const languages = await detectLanguages(installDir);
  const llmSdks = [...new Set([...node.sdks, ...python.sdks])];
  const harness = pickHarness(
    [...node.harnesses, ...python.harnesses],
    agentConfigs,
  );

  return {
    installDir,
    languages,
    llmSdks,
    harness,
    hasBitrouterConfig: fs.existsSync(path.join(installDir, 'bitrouter.yaml')),
    agentConfigs,
  };
}
