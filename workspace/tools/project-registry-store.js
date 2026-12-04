'use strict';

// E1.3 STEP 2 — Persistent Project Registry Store (backend only).
// Persists references to local projects WITHOUT copying/moving/deleting
// project files. Attach-time validation only; E0 stays the sole
// active-workspace authority (this module never calls activateWorkspace).
// Storage: workspace/.tom-state/projects.json (TOM_PROJECTS_FILE override
// for tests). Atomic writes (tmp + rename), 0600 file mode.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const workspaceRoot = require('./workspace-root');

const REGISTRY_VERSION = 1;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveRegistryFile() {
  const override = process.env.TOM_PROJECTS_FILE;
  if (typeof override === 'string' && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  return path.join(__dirname, '..', '.tom-state', 'projects.json');
}

function blankRegistry() {
  return { version: REGISTRY_VERSION, activeId: null, projects: {} };
}

function corruptError(file, detail) {
  const err = new Error(`Project registry is corrupt: ${file} (${detail}). File preserved; fix or remove it manually.`);
  err.code = 'REGISTRY_CORRUPT';
  err.registryFile = file;
  return err;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isIsoString(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  return Number.isFinite(Date.parse(value));
}

function normalizeRegistry(parsed, file) {
  if (!isPlainObject(parsed)) throw corruptError(file, 'root is not an object');
  if (parsed.version !== REGISTRY_VERSION) throw corruptError(file, 'unsupported version');
  if (parsed.activeId !== null && !(typeof parsed.activeId === 'string' && ID_PATTERN.test(parsed.activeId))) {
    throw corruptError(file, 'invalid activeId');
  }
  if (!isPlainObject(parsed.projects)) throw corruptError(file, 'projects is not an object');
  const clean = blankRegistry();
  clean.activeId = parsed.activeId;
  for (const key of Object.keys(parsed.projects)) {
    if (!ID_PATTERN.test(key)) throw corruptError(file, `unsafe project id key: ${key}`);
    const entry = parsed.projects[key];
    if (!isPlainObject(entry)) throw corruptError(file, `entry not an object: ${key}`);
    if (entry.id !== key || !ID_PATTERN.test(entry.id)) throw corruptError(file, `id mismatch: ${key}`);
    if (typeof entry.name !== 'string' || entry.name.trim().length === 0) throw corruptError(file, `bad name: ${key}`);
    if (typeof entry.root !== 'string' || !path.isAbsolute(entry.root)) throw corruptError(file, `bad root: ${key}`);
    if (!isIsoString(entry.addedAt)) throw corruptError(file, `bad addedAt: ${key}`);
    if (entry.lastOpenedAt !== null && !isIsoString(entry.lastOpenedAt)) throw corruptError(file, `bad lastOpenedAt: ${key}`);
    clean.projects[key] = { id: entry.id, name: entry.name, root: entry.root, addedAt: entry.addedAt, lastOpenedAt: entry.lastOpenedAt };
  }
  if (clean.activeId !== null && !Object.prototype.hasOwnProperty.call(clean.projects, clean.activeId)) {
    throw corruptError(file, 'activeId references unknown project');
  }
  return clean;
}

function loadRegistry() {
  const file = resolveRegistryFile();
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { file, registry: blankRegistry() };
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    throw corruptError(file, 'invalid JSON');
  }
  return { file, registry: normalizeRegistry(parsed, file) };
}

function saveRegistryAtomic(file, registry) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  try { fs.chmodSync(dir, DIR_MODE); } catch (_) { /* best effort */ }
  const tmp = path.join(dir, `.projects.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(registry, null, 2) + '\n', { mode: FILE_MODE });
  try { fs.chmodSync(tmp, FILE_MODE); } catch (_) { /* best effort */ }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, FILE_MODE); } catch (_) { /* best effort */ }
}

function freezeProject(entry) {
  return Object.freeze({ ...entry });
}

// Serializes in-process mutations; each op re-reads inside the queue.
let mutationQueue = Promise.resolve();
function enqueueMutation(fn) {
  const op = mutationQueue.then(fn);
  mutationQueue = op.catch(() => {});
  return op;
}

function listProjects() {
  const { registry } = loadRegistry();
  return Object.values(registry.projects)
    .sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)) || String(a.id).localeCompare(String(b.id)))
    .map(freezeProject);
}

function getProjectById(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return null;
  const { registry } = loadRegistry();
  if (!Object.prototype.hasOwnProperty.call(registry.projects, id)) return null;
  return freezeProject(registry.projects[id]);
}

function getActiveProjectId() {
  const { registry } = loadRegistry();
  if (registry.activeId === null) return null;
  if (!Object.prototype.hasOwnProperty.call(registry.projects, registry.activeId)) return null;
  return registry.activeId;
}

function addProject(root) {
  return enqueueMutation(() => {
    const validated = workspaceRoot.validateWorkspaceRoot(root, 'registry-attach');
    const canonical = validated.root;
    const { file, registry } = loadRegistry();
    for (const existing of Object.values(registry.projects)) {
      if (existing.root === canonical) {
        const err = new Error(`Project is already registered: ${canonical}`);
        err.code = 'DUPLICATE_ROOT';
        err.existingId = existing.id;
        throw err;
      }
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const entry = { id, name: path.basename(canonical) || 'workspace', root: canonical, addedAt: now, lastOpenedAt: null };
    registry.projects[id] = entry;
    saveRegistryAtomic(file, registry);
    return freezeProject(entry);
  });
}

function setActiveProject(id) {
  return enqueueMutation(() => {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
      const err = new Error('Unknown project id');
      err.code = 'PROJECT_NOT_FOUND';
      throw err;
    }
    const { file, registry } = loadRegistry();
    if (!Object.prototype.hasOwnProperty.call(registry.projects, id)) {
      const err = new Error('Unknown project id');
      err.code = 'PROJECT_NOT_FOUND';
      throw err;
    }
    registry.activeId = id;
    registry.projects[id].lastOpenedAt = new Date().toISOString();
    saveRegistryAtomic(file, registry);
    return freezeProject(registry.projects[id]);
  });
}

module.exports = {
  listProjects,
  getProjectById,
  addProject,
  setActiveProject,
  getActiveProjectId,
  _resolveRegistryFile: resolveRegistryFile,
  _blankRegistry: blankRegistry,
  REGISTRY_VERSION
};

