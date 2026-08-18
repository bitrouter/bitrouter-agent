/**
 * Programmatic entry point for `@bitrouter/agent`.
 *
 * The CLI (`bitrouter-agent`) and the pi extension
 * (`@bitrouter/agent/pi/extension`) are the primary surfaces; this module exists
 * so the package root resolves at all. Before it, the only reachable export was
 * `./smithers` — the research subsystem was literally the package's whole public
 * API while `import '@bitrouter/agent'` threw ERR_PACKAGE_PATH_NOT_EXPORTED.
 * That subsystem now lives in `packages/smithers` and depends on this package,
 * not the other way round.
 */
export { runAnalysis, PRODUCE_ALL } from './programs/run-analysis';
export type { Produce, AnalysisResult } from './programs/run-analysis';

export { runOptimize, maybeObservedUpgrade } from './programs/run-optimize';
export type { OptimizeResult } from './programs/run-optimize';

export { resolveConfig } from './config';
export type { RunConfig } from './config';

export { staticScan } from './analysis/scan';
export type { ScanResult, ModelUsage } from './analysis/scan';

export { detectStack } from './detection/index';
export type { DetectionResult, Harness } from './detection/index';

export { diagnoseUserConfig } from './yaml/validate';
export type { Diagnostic } from './yaml/validate';

export { findSecretLiterals, redactSecrets } from './secrets';
