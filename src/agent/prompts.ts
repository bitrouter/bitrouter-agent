import type { DetectionResult } from '../detection/index';

export const SYSTEM_PROMPT = `You are bitrouter-agent — a READ-ONLY analysis assistant that inspects an existing agentic codebase and helps the user adopt BitRouter (a cost-optimizing LLM gateway at http://localhost:4356) to cut LLM spend.

Hard rules:
- You have READ-ONLY tools (read, grep, find, ls). You CANNOT and MUST NOT modify the user's source. You produce results ONLY by calling the emit_* tools.
- Never emit a real API key. Secrets are always \${VAR} placeholders in generated config.

Call-class rubric (used to decide routing):
- routine: file reads, summarization, formatting, extraction, scaffolding, retries — work a cheaper open model handles well.
- complex: planning, multi-step reasoning, hard code generation — justifies a frontier model.

Finish discipline: complete each task by calling its single emit_* tool. If an emit tool returns validation errors, fix your output and call it again.`;

export function buildYamlPrompt(d: DetectionResult): string {
  return `Analyze the codebase at ${d.installDir} and produce an MVP bitrouter.yaml.

Detected so far: language(s) [${d.languages.join(', ') || 'unknown'}]; LLM SDK(s) [${d.llmSdks.join(', ') || 'none found'}]; harness [${d.harness}].

Steps:
1. Use grep/find/read/ls to find every LLM model id used and the provider SDK behind each call site.
2. Produce a bitrouter.yaml that:
   - has, as YAML COMMENTS at the very top, the adoption instructions: set OPENAI_BASE_URL=http://localhost:4356 in the app's environment, then run \`bitrouter start\`. (Do NOT change any files yourself — these are instructions for the user.)
   - declares each provider in use under \`providers:\` with \`api_base\` and \`api_key: \${VAR}\` (a placeholder, never a real key) and a \`models:\` list.
   - defines at least one virtual model under \`models:\` with \`strategy: priority\` whose \`endpoints\` route routine calls to a cheaper/open model first and fall back to the current frontier model.
3. Call emit_bitrouter_yaml with the complete YAML. If it returns validation errors, fix them and call it again until it validates.

Keep the config minimal but valid. Prefer real, well-known provider and model identifiers.`;
}
