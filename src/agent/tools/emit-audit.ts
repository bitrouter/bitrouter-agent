import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { writeAuditArtifact, mergeAnalysis } from '../../artifacts';

/**
 * Writes the human-readable audit (bitrouter-audit.md) and merges the
 * structured model inventory into .bitrouter/analysis.json.
 */
export function createEmitAuditTool(
  outDir: string,
  onEmit: (file: string) => void,
) {
  return defineTool({
    name: 'emit_audit_report',
    label: 'Emit audit report',
    description:
      'Write the audit report (bitrouter-audit.md) and merge the structured model inventory into .bitrouter/analysis.json.',
    parameters: Type.Object({
      markdown: Type.String({
        description: 'The full audit report, in Markdown.',
      }),
      harness: Type.Optional(Type.String()),
      models: Type.Array(
        Type.Object({
          id: Type.String(),
          callSites: Type.Array(Type.String()),
          callClass: Type.String(),
        }),
      ),
    }),
    async execute(_toolCallId, params) {
      const md = await writeAuditArtifact(outDir, params.markdown);
      const analysisFile = await mergeAnalysis(outDir, {
        harness: params.harness,
        models: params.models,
      });
      onEmit(md);
      onEmit(analysisFile);
      return {
        content: [
          { type: 'text' as const, text: `Wrote ${md} and ${analysisFile}.` },
        ],
        details: {},
      };
    },
  });
}
