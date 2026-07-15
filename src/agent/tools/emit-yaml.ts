import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { validateBitrouterYaml } from '../../yaml/validate';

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
      const result = await validateBitrouterYaml(params.yaml);
      if (!result.ok) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Validation failed (${result.validator}):\n${result.errors.join('\n')}\n\nFix the YAML and call emit_bitrouter_yaml again.`,
            },
          ],
          details: {},
        };
      }
      const file = path.join(outDir, 'bitrouter.yaml');
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, params.yaml, 'utf8');
      onEmit(file);
      return {
        content: [
          {
            type: 'text' as const,
            text: `Wrote ${file} (validated via ${result.validator}).`,
          },
        ],
        details: {},
      };
    },
  });
}
