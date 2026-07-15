import { defineConfig } from 'tsup';

// Bundle the CLI into dist/bin.js. node_modules are kept external (required at
// runtime) — important because pi-coding-agent uses dynamic imports that must
// not be bundled.
export default defineConfig({
  entry: ['bin.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  splitting: false,
  skipNodeModulesBundle: true,
  shims: false,
});
