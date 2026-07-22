import { defineConfig } from 'tsup';

// Bundle the CLI into dist/bin.js. node_modules are kept external (required at
// runtime) — important because pi-coding-agent uses dynamic imports that must
// not be bundled.
export default defineConfig({
  // Object form pins output paths: dist/bin.js, dist/pi/extension.js,
  // dist/pi/launch.js (the `bitrouter` branded launcher).
  entry: {
    bin: 'bin.ts',
    'pi/extension': 'src/pi/extension.ts',
    'pi/launch': 'src/pi/launch.ts',
    smithers: 'src/smithers/agent.ts',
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
