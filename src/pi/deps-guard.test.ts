import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

/** Dependencies the spec forbids (Bun / OpenTUI / Ink / React / native addons). */
const FORBIDDEN = [
  'bun',
  'bun:ffi',
  '@opentui',
  'opentui',
  'ink',
  'react',
  'react-dom',
  'node-gyp',
  'prebuild-install',
  'node-pre-gyp',
];

describe('constraints (Node-only distribution, no stray markers)', () => {
  it('adds no Bun / OpenTUI / Ink / React / native-addon dependency', () => {
    const pkg = JSON.parse(
      readFileSync(path.join(root, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const names = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ].map((n) => n.toLowerCase());
    for (const bad of FORBIDDEN) {
      expect(names).not.toContain(bad);
    }
  });

  it('leaves no leftover spec work-markers in src/pi or the spec doc', () => {
    // Assemble the marker at runtime so this test file is not itself a hit, and
    // strip inline `code` spans so the spec's own documentation of the marker
    // convention (always backtick-wrapped) is not mistaken for a real marker.
    const marker = ['TODO', '(tui-spec)'].join('');
    const hasMarker = (file: string): boolean =>
      readFileSync(file, 'utf8')
        .replace(/`[^`\n]*`/g, '')
        .includes(marker);

    const offenders: string[] = [];
    const walk = (d: string): void => {
      for (const entry of readdirSync(d)) {
        const p = path.join(d, entry);
        if (statSync(p).isDirectory()) walk(p);
        else if ((p.endsWith('.ts') || p.endsWith('.md')) && hasMarker(p)) {
          offenders.push(p);
        }
      }
    };
    walk(path.join(root, 'src', 'pi'));
    const spec = path.join(root, 'TUI-SPEC.md');
    if (hasMarker(spec)) offenders.push(spec);

    expect(offenders).toEqual([]);
  });
});
