import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkillsFromDir } from '@earendil-works/pi-coding-agent';

const skillsRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../skills',
);

describe('bundled bitrouter skill (T-M5)', () => {
  it('is discoverable and parses with valid frontmatter', () => {
    const res = loadSkillsFromDir({
      dir: skillsRoot,
      source: 'bitrouter-test',
    });
    expect(res.diagnostics).toEqual([]); // no parse/validation problems
    const skill = res.skills.find((s) => s.name === 'bitrouter');
    expect(skill).toBeDefined();
    expect(skill?.description.length).toBeGreaterThan(20);
  });
});
