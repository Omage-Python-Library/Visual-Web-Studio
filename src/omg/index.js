// OMG Extension System, Phase 0: foundations only (manifest, permissions, package validation).
// Nothing here is connected to the application yet.
export * from './semver.js';
export * from './permissions.js';
export * from './limits.js';
export { validateEntryPath, validateManifestFilePath } from './paths.js';
export * from './manifest.js';
export { inspectPackage } from './package.js';
