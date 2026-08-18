import { defineConfig } from 'tsup';

// Bundle the CLI into dist/bin.js. node_modules are kept external (required at
// runtime) — important because pi-coding-agent uses dynamic imports that must
// not be bundled.
export default defineConfig({
  // Object form pins output paths: dist/bin.js (the sole bin), dist/index.js
  // (the package root export), and dist/pi/extension.js. There is no smithers
  // entry: that subsystem is its own package (packages/smithers).
  entry: {
    bin: 'bin.ts',
    index: 'src/index.ts',
    'pi/extension': 'src/pi/extension.ts',
  },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  splitting: false,
  skipNodeModulesBundle: true,
  shims: false,
  dts: true,
});
