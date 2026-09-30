'use strict';

// TOM Workspace Root — portable single-project workspace configuration.
//
// Precedence (explicit, deterministic):
//   1. TOM_WORKSPACE_ROOT (preferred)
//   2. TOM_PROJECT_ROOT (accepted alias)
//   3. TOM_WORKSPACE (accepted alias)
//   4. Intentionally retained legacy default (/Users/tdurg/Projects/Drop)
//      so existing checkouts keep working. If no configured value exists and
//      the legacy default is absent, resolution fails clearly instead of
//      silently operating on an unknown directory.
//
// This is NOT multi-project support: exactly one canonical root is resolved.

const fs = require('node:fs');
const path = require('node:path');

const LEGACY_DEFAULT_ROOT = '/Users/tdurg/Projects/Drop';
const ENV_KEYS = ['TOM_WORKSPACE_ROOT', 'TOM_PROJECT_ROOT', 'TOM_WORKSPACE'];

function firstConfigured(env) {
  const source = env || {};
  for (const key of ENV_KEYS) {
    const raw = source[key];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return { key, value: raw.trim() };
    }
  }
  return null;
}

function resolveWorkspaceRoot(options = {}) {
  const env = options.env || process.env;
  const configured = firstConfigured(env);
  const source = configured ? configured.key : 'legacy-default';
  const candidate = configured ? configured.value : LEGACY_DEFAULT_ROOT;

  if (!candidate || typeof candidate !== 'string' || !candidate.trim()) {
    throw new Error('TOM workspace root is not configured: set TOM_WORKSPACE_ROOT to an existing directory');
  }

  const resolved = path.resolve(candidate.trim());

  let stat = null;
  try {
    stat = fs.statSync(resolved);
  } catch (_) {
    throw new Error(
      `TOM workspace root is not accessible: ${resolved} (source: ${source}). ` +
      'Set TOM_WORKSPACE_ROOT to an existing directory.'
    );
  }
  if (!stat.isDirectory()) {
    throw new Error(
      `TOM workspace root is not a directory: ${resolved} (source: ${source}). ` +
      'Set TOM_WORKSPACE_ROOT to an existing directory.'
    );
  }

  let canonical = null;
  try {
    canonical = fs.realpathSync(resolved);
  } catch (_) {
    throw new Error(
      `TOM workspace root canonical path is unavailable: ${resolved} (source: ${source}).`
    );
  }
  if (!path.isAbsolute(canonical)) {
    throw new Error(`TOM workspace root canonical path is not absolute: ${canonical} (source: ${source}).`);
  }

  return { root: canonical, source, configured: Boolean(configured), legacyDefault: LEGACY_DEFAULT_ROOT };
}

let cachedRoot = null;
let cachedInfo = null;

function getWorkspaceRoot() {
  if (!cachedRoot) {
    cachedInfo = resolveWorkspaceRoot();
    cachedRoot = cachedInfo.root;
  }
  return cachedRoot;
}

function getWorkspaceInfo() {
  if (!cachedInfo) {
    cachedInfo = resolveWorkspaceRoot();
    cachedRoot = cachedInfo.root;
  }
  return { ...cachedInfo };
}

function getWorkspaceName() {
  const root = getWorkspaceRoot();
  return path.basename(root) || 'workspace';
}

function _resetWorkspaceRootForTests() {
  cachedRoot = null;
  cachedInfo = null;
}

module.exports = {
  resolveWorkspaceRoot,
  getWorkspaceRoot,
  getWorkspaceInfo,
  getWorkspaceName,
  _resetWorkspaceRootForTests,
  LEGACY_DEFAULT_ROOT,
  ENV_KEYS
};
