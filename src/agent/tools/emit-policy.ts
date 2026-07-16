import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { writeOptimizedYamlArtifact } from '../../artifacts';
import { findSecretLiterals } from '../../secrets';

/**
 * The agent supplies only the YAML content; the host fixes the path to
 * `<outDir>/bitrouter.optimized.yaml` — a NEW file, never the user's own
 * `bitrouter.yaml` — so zero-write holds by construction.
 */
export function createEmitOptimizedYamlTool(
  outDir: string,
  onEmit: (file: string) => void,
) {
  return defineTool({
    name: 'emit_optimized_yaml',
    label: 'Emit bitrouter.optimized.yaml',
    description:
      'Validate and write the proposed tightened bitrouter.optimized.yaml policy. If validation fails, the errors are returned — fix them and call this tool again.',
    parameters: Type.Object({
      yaml: Type.String({
        description: 'The full proposed bitrouter.optimized.yaml content.',
      }),
    }),
    async execute(_toolCallId, params) {
      const leaks = findSecretLiterals(params.yaml);
      if (leaks.length > 0) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Refusing to write: the config contains literal secrets (${leaks.join(', ')}). Replace every key with a \${VAR} placeholder and call emit_optimized_yaml again.`,
            },
          ],
          details: {},
        };
      }
      const res = await writeOptimizedYamlArtifact(outDir, params.yaml);
      if (!res.ok) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Validation failed (${res.validator}):\n${res.errors.join('\n')}\n\nFix the YAML and call emit_optimized_yaml again.`,
            },
          ],
          details: {},
        };
      }
      onEmit(res.file);
      return {
        content: [
          {
            type: 'text' as const,
            text: `Wrote ${res.file} (validated via ${res.validator}).`,
          },
        ],
        details: {},
      };
    },
  });
}
