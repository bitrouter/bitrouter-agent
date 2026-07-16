import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { writeYamlArtifact } from '../../artifacts';
import { findSecretLiterals } from '../../secrets';

/**
 * The agent supplies only the YAML content; the target path is fixed to
 * `<outDir>/bitrouter.yaml` by the host, so the agent can never write outside
 * the artifact location (zero-write safety by construction).
 */
export function createEmitYamlTool(
  outDir: string,
  onEmit: (file: string) => void,
) {
  return defineTool({
    name: 'emit_bitrouter_yaml',
    label: 'Emit bitrouter.yaml',
    description:
      'Validate and write the generated bitrouter.yaml policy file. If validation fails, the errors are returned — fix them and call this tool again.',
    parameters: Type.Object({
      yaml: Type.String({
        description: 'The full bitrouter.yaml file content.',
      }),
    }),
    async execute(_toolCallId, params) {
      const leaks = findSecretLiterals(params.yaml);
      if (leaks.length > 0) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Refusing to write: the config contains literal secrets (${leaks.join(', ')}). Replace every key with a \${VAR} placeholder and call emit_bitrouter_yaml again.`,
            },
          ],
          details: {},
        };
      }
      const res = await writeYamlArtifact(outDir, params.yaml);
      if (!res.ok) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Validation failed (${res.validator}):\n${res.errors.join('\n')}\n\nFix the YAML and call emit_bitrouter_yaml again.`,
            },
          ],
          details: {},
        };
      }
      onEmit(res.file);
      const note = res.redirected
        ? ' (an existing bitrouter.yaml was preserved; this is a proposal to review)'
        : '';
      return {
        content: [
          {
            type: 'text' as const,
            text: `Wrote ${res.file} (validated via ${res.validator})${note}.`,
          },
        ],
        details: {},
      };
    },
  });
}
