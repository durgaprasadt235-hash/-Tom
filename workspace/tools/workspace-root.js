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
const { AsyncLocalStorage } = require('node:async_hooks');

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
  try {
    fs.accessSync(canonical, fs.constants.R_OK | fs.constants.X_OK);
  } catch (_) {
    throw new Error(`TOM workspace root is not readable: ${canonical} (source: ${source}).`);
  }
  if (!path.isAbsolute(canonical)) {
    throw new Error(`TOM workspace root canonical path is not absolute: ${canonical} (source: ${source}).`);
  }

  return { root: canonical, source, configured: Boolean(configured), legacyDefault: LEGACY_DEFAULT_ROOT };
}

const operationContext = new AsyncLocalStorage();
let activeContext = null;
let activationQueue = Promise.resolve();
let activationCoordinator = null;

function freezeContext(info, generation) {
  return Object.freeze({
    root: info.root,
    canonicalRoot: info.root,
    name: path.basename(info.root) || 'workspace',
    source: info.source,
    configured: info.configured,
    legacyDefault: info.legacyDefault,
    generation
  });
}

function ensureActiveContext() {
  if (!activeContext) activeContext = freezeContext(resolveWorkspaceRoot(), 1);
  return activeContext;
}

function validateWorkspaceRoot(candidate, source = 'user-selected') {
  if (typeof candidate !== 'string' || !candidate.trim()) {
    throw new Error('TOM workspace root must be a non-empty directory path');
  }
  const resolved = path.resolve(candidate.trim());
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (_) {
    throw new Error(`TOM workspace root is not accessible: ${resolved}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`TOM workspace root is not a directory: ${resolved}`);
  }
  let canonical;
  try {
    canonical = fs.realpathSync(resolved);
    fs.accessSync(canonical, fs.constants.R_OK | fs.constants.X_OK);
  } catch (_) {
    throw new Error(`TOM workspace root is not readable: ${resolved}`);
  }
  if (!path.isAbsolute(canonical)) {
    throw new Error(`TOM workspace root canonical path is not absolute: ${canonical}`);
  }
  return {
    root: canonical,
    source,
    configured: source !== 'user-selected',
    legacyDefault: LEGACY_DEFAULT_ROOT
  };
}

function getWorkspaceRoot() {
  return getOperationWorkspaceContext().root;
}

function getWorkspaceInfo() {
  const context = getOperationWorkspaceContext();
  return {
    root: context.root,
    source: context.source,
    configured: context.configured,
    legacyDefault: context.legacyDefault
  };
}

function getWorkspaceName() {
  return getOperationWorkspaceContext().name;
}

function getWorkspaceContext() {
  return ensureActiveContext();
}

function getOperationWorkspaceContext() {
  return operationContext.getStore() || ensureActiveContext();
}

function runWithWorkspaceContext(callback, context = getWorkspaceContext()) {
  if (typeof callback !== 'function') throw new TypeError('Workspace operation callback is required');
  return operationContext.run(context, callback);
}

function registerActivationCoordinator(coordinator) {
  if (typeof coordinator !== 'function') throw new TypeError('Workspace lifecycle coordinator is required');
  if (activationCoordinator && activationCoordinator !== coordinator) {
    throw new Error('Workspace lifecycle coordinator is already registered');
  }
  activationCoordinator = coordinator;
}

function activateWorkspace(candidate) {
  const activation = activationQueue.then(async () => {
    const validated = validateWorkspaceRoot(candidate);
    if (!activationCoordinator) throw new Error('Workspace activation lifecycle is unavailable');
    const previous = ensureActiveContext();
    const next = freezeContext(validated, previous.generation + 1);
    await activationCoordinator({ previous, next });
    activeContext = next;
    return next;
  });
  activationQueue = activation.catch(() => {});
  return activation;
}

function _resetWorkspaceRootForTests() {
  activeContext = null;
  activationQueue = Promise.resolve();
}

module.exports = {
  resolveWorkspaceRoot,
  validateWorkspaceRoot,
  registerActivationCoordinator,
  activateWorkspace,
  getWorkspaceContext,
  getOperationWorkspaceContext,
  runWithWorkspaceContext,
  getWorkspaceRoot,
  getWorkspaceInfo,
  getWorkspaceName,
  _resetWorkspaceRootForTests,
  LEGACY_DEFAULT_ROOT,
  ENV_KEYS
};
