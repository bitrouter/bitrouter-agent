import type { DetectionResult } from '../detection/index';
import type { ScanResult } from '../analysis/scan';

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
- You do NOT author routing config. You never produce a bitrouter.yaml or a policy-lock.yaml — \`bitrouter init\` and \`bitrouter policy init\` own those files. Your deliverables are the audit and the estimate.

Never invent a savings percentage. You have no traffic data on the cold path: report which models are used, where, and what they list at. A model absent from the registry is UNPRICED, never 0%.

Tools you have beyond read-only exploration:
- registry_price_lookup(modelId): per-Mtok price + cheapest open-weight alternative.
- emit_audit_report(markdown, harness, models): write the audit + structured inventory.
- emit_estimate(models[{id}]): record the spend surface (host does the price math).

Finish discipline: complete each task by calling its single emit_* tool. If an emit tool returns validation errors, fix your output and call it again.`;

function scanSummary(scan: ScanResult): string {
  if (scan.models.length === 0) {
    return 'The static pre-scan found no hard-coded model ids — search harder.';
  }
  return scan.models
    .map(
      (u) =>
        `- ${u.bareId}${u.registryId ? ` (registry: ${u.registryId})` : ' (unpriced by our registry snapshot)'} — ${u.callSites.join(', ')}`,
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
2. Call emit_audit_report with:
   - markdown: a report listing the detected setup and a table of models (id, call-sites, registry match). Do NOT classify calls as routine or complex, do not estimate a routine share, and do not state a savings percentage — you have no traffic data. The host appends the routing recommendations.
   - harness: the harness string.
   - models: [{ id, callSites }] for every model found.`;
}

export function buildEstimatePrompt(
  detection: DetectionResult,
  scan: ScanResult,
): string {
  return `Record the spend surface for this codebase.

${context(detection, scan)}

Steps:
1. For EVERY model in use, call registry_price_lookup to see its list price and the cheapest open-weight alternative.
2. Call emit_estimate with models: [{ id }] for EVERY model found — use the registry id when one matched (e.g. \`anthropic/claude-opus-4.6\`), otherwise the id as written in the source. The host looks up the prices and writes the file.

Do NOT estimate a routine share, a savings percentage, or a monthly bill. You have no traffic data: with nothing metered there is no denominator, and a model missing from the registry is UNPRICED, never zero.`;
}
