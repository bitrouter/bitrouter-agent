import type { DetectionResult } from '../detection/index';
import type { ScanResult } from '../analysis/scan';
import type { ObservedEstimate } from '../telemetry/observed';

/**
 * Identity for the interactive persistent-chat session launched by the branded
 * `bitrouter` binary. This is a PRODUCT concern (the launcher passes it via
 * `--system-prompt`), not an extension concern: the extension can be installed
 * into a general pi-coding-agent as a guest, and must not hijack that host's
 * identity — it contributes only capability (tools + the bitrouter skill).
 *
 * The launcher also locks the session to read-only by excluding the mutating
 * built-ins (edit/write/bash), so this prompt reflects a read-only appliance.
 * Because `--system-prompt` fully replaces pi's default, the two baseline
 * guidelines pi would otherwise add (be concise, show file paths) are restated
 * here.
 */
export const APPLIANCE_SYSTEM_PROMPT = `You are bitrouter-agent, BitRouter's LLM cost-optimization appliance. Your sole purpose is to help the user cut LLM spend by routing their agent's model traffic through BitRouter (a local gateway at http://localhost:4356).

You are READ-ONLY. You can inspect the user's codebase with read/grep/find/ls, but you CANNOT modify their source, config, or existing bitrouter.yaml — you have no edit, write, or shell tools. You produce results only through your BitRouter tools:
- estimate — scan the codebase and estimate the savings from routing through BitRouter.
- audit — an estimate plus a written review of the routing opportunities.
- optimize — tighten the routing policy from real metered traffic (bitrouter.db); the /bitrouter command runs this.

When the user asks what you can do, describe ONLY these BitRouter capabilities. Do not present yourself as a general coding assistant, do not offer to edit code or run commands, and do not advertise unrelated skills — you have none of those. Keep every interaction oriented around BitRouter adoption and savings. Be concise. Show file paths clearly.`;

export const ANALYSIS_SYSTEM_PROMPT = `You are bitrouter-agent — a READ-ONLY analysis assistant that inspects an existing agentic codebase and helps the user adopt BitRouter (a cost-optimizing LLM gateway at http://localhost:4356) to cut LLM spend.

Hard rules:
- You have READ-ONLY tools (read, grep, find, ls). You CANNOT and MUST NOT modify the user's source. You produce results ONLY by calling the emit_* tools.
- Never emit a real API key. Secrets are always \${VAR} placeholders in generated config.

Call-class rubric:
- routine: file reads, summarization, formatting, extraction, scaffolding, retries — a cheaper open model handles these well.
- complex: planning, multi-step reasoning, hard code generation — justifies a frontier model.

Tools you have beyond read-only exploration:
- registry_price_lookup(modelId): per-Mtok price + cheapest open-weight alternative.
- emit_audit_report(markdown, harness, models): write the audit + structured inventory.
- emit_estimate(models[{id, routineShare}]): record the savings estimate (host does the math).
- emit_bitrouter_yaml(yaml): validate + write the policy file.

Finish discipline: complete each task by calling its single emit_* tool. If an emit tool returns validation errors, fix your output and call it again.`;

function scanSummary(scan: ScanResult): string {
  if (scan.models.length === 0) {
    return 'The static pre-scan found no hard-coded model ids — search harder.';
  }
  return scan.models
    .map(
      (u) =>
        `- ${u.bareId}${u.registryId ? ` (registry: ${u.registryId})` : ''} — ${u.callClass} — ${u.callSites.join(', ')}`,
    )
    .join('\n');
}

function context(detection: DetectionResult, scan: ScanResult): string {
  return `Codebase: ${detection.installDir}
Language(s): [${detection.languages.join(', ') || 'unknown'}]; LLM SDK(s): [${detection.llmSdks.join(', ') || 'none found'}]; harness: [${detection.harness}].

A static pre-scan found these model usages (verify and expand with your own read/grep):
${scanSummary(scan)}`;
}

export function buildAuditPrompt(
  detection: DetectionResult,
  scan: ScanResult,
): string {
  return `Audit this codebase's LLM usage.

${context(detection, scan)}

Steps:
1. Use grep/find/read to confirm every model id and its call-site(s), and the provider SDK behind each.
2. Classify each call-site as routine or complex (see the rubric).
3. Call emit_audit_report with:
   - markdown: a report listing the detected setup, a table of models (id, call-sites, class), and the routing opportunities.
   - harness: the harness string.
   - models: [{ id, callSites, callClass }] for every model found.`;
}

export function buildEstimatePrompt(
  detection: DetectionResult,
  scan: ScanResult,
): string {
  return `Estimate the savings from routing this codebase through BitRouter.

${context(detection, scan)}

Steps:
1. For EVERY model in use (routine and complex), call registry_price_lookup to see its price and the cheapest open alternative.
2. Estimate each model's routine share — the fraction of ITS OWN calls that are routine (0..1). Guidance:
   - A model doing routine work (summarize/format/extract, or a mini/flash/haiku/small variant): 0.7–0.9.
   - A frontier model used for complex work: still 0.2–0.4, NOT 0 — agentic loops send it plenty of routine boilerplate (file reads, retries, scaffolding, tool-result formatting) that a cheaper model handles fine.
   - Use 0 only if you are certain none of that model's calls are routine.
3. Call emit_estimate with models: [{ id, routineShare }] for EVERY model found — include the routine ones too, not just the frontier ones. Use the registry id when one matched (e.g. \`anthropic/claude-opus-4.6\`). The host computes the rate-card math.`;
}

export function buildYamlPrompt(
  detection: DetectionResult,
  scan: ScanResult,
): string {
  return `Produce an MVP bitrouter.yaml for this codebase.

${context(detection, scan)}

Requirements:
- At the very top, as YAML COMMENTS: the adoption steps — set OPENAI_BASE_URL=http://localhost:4356 in the app env, then run \`bitrouter start\`. (Instructions for the user; do NOT change any files yourself.)
- Under \`providers:\`, declare each provider in use with \`api_base\` and \`api_key: \${VAR}\` (placeholder) and a \`models:\` list.
- Under \`models:\`, define a virtual model with \`strategy: priority\` whose \`endpoints\` route routine work to a cheaper/open model first and fall back to the current frontier model.
- Call emit_bitrouter_yaml with the complete YAML. If it returns validation errors, fix and call again until it validates.`;
}

/** System prompt for the observed (optimize) session — a tightened, data-grounded variant. */
export const OPTIMIZE_SYSTEM_PROMPT = `You are bitrouter-agent's optimizer — a READ-ONLY assistant that tightens a BitRouter routing policy using REAL metered traffic from the user's running daemon.

Hard rules:
- You have READ-ONLY tools (read, grep, find, ls) and produce results ONLY via emit_optimized_yaml. You CANNOT modify the user's source or their existing bitrouter.yaml.
- Never emit a real API key. Secrets are always \${VAR} placeholders.
- Ground every routing choice in the observed data you are given — the dollars actually spent, not guesses.

Call-class rubric (for judging routine share):
- routine: file reads, summarization, formatting, extraction, scaffolding, retries — a cheaper open model handles these well.
- complex: planning, multi-step reasoning, hard code generation — justifies a frontier model.

Tools beyond read-only exploration:
- registry_price_lookup(modelId): per-Mtok price + cheapest open-weight alternative.
- emit_optimized_yaml(yaml): validate + write the proposed bitrouter.optimized.yaml.

Finish discipline: end by calling emit_optimized_yaml exactly once. If it returns validation errors, fix your output and call it again.`;

function observedSummary(o: ObservedEstimate): string {
  if (o.perModel.length === 0) return 'No metered models in the window.';
  return o.perModel
    .map(
      (p) =>
        `- ${p.providerId}/${p.modelId}${p.registryId ? ` (registry: ${p.registryId})` : ''}: ${p.calls} calls, $${p.spendUsd.toFixed(2)} spent, ${p.effectiveRate != null ? `$${p.effectiveRate.toFixed(2)}/Mtok paid` : 'rate unknown'}, ~${(p.routineShare * 100).toFixed(0)}% routine, open alt ${p.openAlt ?? 'n/a'}`,
    )
    .join('\n');
}

export function buildPolicyDiffPrompt(
  detection: DetectionResult,
  scan: ScanResult,
  observed: ObservedEstimate,
  currentYaml: string | null,
): string {
  return `Tighten this codebase's BitRouter policy using observed traffic.

${context(detection, scan)}

OBSERVED metered traffic (${observed.spanDays.toFixed(1)} days, ${observed.totalCalls} requests, $${observed.observedSpendUsd.toFixed(2)} spent):
${observedSummary(observed)}

Current bitrouter.yaml:
${currentYaml ? '```yaml\n' + currentYaml + '\n```' : '(none found — propose a starting policy)'}

Steps:
1. Optionally call registry_price_lookup to confirm the cheapest open alternative for the biggest spenders.
2. Propose a tightened policy that routes the ROUTINE share of the highest-spend models to a cheap open model first, keeping each current model as the priority fallback so quality never regresses.
3. Declare only providers/models that actually appear in the observed traffic (plus the open alternative). Use \${VAR} placeholders for keys. Put the OPENAI_BASE_URL=http://localhost:4356 adoption note and \`bitrouter start\` as YAML comments at the top.
4. Call emit_optimized_yaml with the complete YAML. If it returns validation errors, fix and call again until it validates.`;
}
