// Governed project registration for TOM.
//
// The authorized project root is configuration, not a machine-specific
// constant. Operators register projects with TOM_PROJECT_ROOT or
// TOM_PROJECTS_JSON; the default preserves the historical local layout
// (~/Projects/Drop) without hardcoding a username or absolute Mac path.

const os = require("node:os");
const path = require("node:path");

const DEFAULT_ENTERPRISE_ID = "local-enterprise";
const DEFAULT_PROJECT_ID = "drop";
const DEFAULT_PROJECT_NAME = "Drop";

function cleanString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function resolveProjectRoot(env = process.env, homeDir = os.homedir()) {
  const configured = cleanString(env.TOM_PROJECT_ROOT) || cleanString(env.TOM_DROP_ROOT);
  if (configured) return path.resolve(configured);
  return path.join(homeDir, "Projects", "Drop");
}

function normalizeProject(input, fallbackRoot) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Registered project must be an object");
  }
  const id = cleanString(input.id);
  const rootInput = cleanString(input.root) || cleanString(input.rootPath) || cleanString(input.path) || fallbackRoot;
  if (!id) throw new Error("Registered project id is required");
  if (!rootInput) throw new Error(`Registered project ${id} root is required`);
  const root = path.resolve(rootInput);
  return Object.freeze({
    id,
    enterpriseId: cleanString(input.enterpriseId) || DEFAULT_ENTERPRISE_ID,
    name: cleanString(input.name) || id,
    root,
    rootPath: root
  });
}

function parseProjectsJson(raw) {
  const text = cleanString(raw);
  if (!text) return [];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("TOM_PROJECTS_JSON must be valid JSON");
  }
  if (Array.isArray(parsed)) return parsed.map((entry) => normalizeProject(entry));
  if (parsed && typeof parsed === "object") {
    return Object.entries(parsed).map(([id, entry]) => normalizeProject({ id, ...(entry || {}) }));
  }
  throw new Error("TOM_PROJECTS_JSON must be an array or object");
}

function getRegisteredProjects(env = process.env, homeDir = os.homedir()) {
  const byId = new Map();
  const defaultProject = normalizeProject({
    id: cleanString(env.TOM_PROJECT_ID) || DEFAULT_PROJECT_ID,
    name: cleanString(env.TOM_PROJECT_NAME) || DEFAULT_PROJECT_NAME,
    enterpriseId: cleanString(env.TOM_ENTERPRISE_ID) || DEFAULT_ENTERPRISE_ID,
    root: resolveProjectRoot(env, homeDir)
  });
  byId.set(defaultProject.id, defaultProject);
  for (const project of parseProjectsJson(env.TOM_PROJECTS_JSON)) {
    byId.set(project.id, project);
  }
  return Object.freeze([...byId.values()]);
}

function getProject(projectId, env = process.env, homeDir = os.homedir()) {
  if (typeof projectId !== "string") return null;
  return getRegisteredProjects(env, homeDir).find((project) => project.id === projectId) || null;
}

function getActiveProject(env = process.env, homeDir = os.homedir()) {
  const projects = getRegisteredProjects(env, homeDir);
  const activeId = cleanString(env.TOM_ACTIVE_PROJECT_ID) || cleanString(env.TOM_PROJECT_ID) || DEFAULT_PROJECT_ID;
  return projects.find((project) => project.id === activeId) || projects[0];
}

const ACTIVE_PROJECT = getActiveProject();
const PROJECT_ROOT = ACTIVE_PROJECT.root;
const PROJECT_ID = ACTIVE_PROJECT.id;
const PROJECT_NAME = ACTIVE_PROJECT.name;
// Legacy alias: existing tools import DROP_ROOT as "the authorized root".
const DROP_ROOT = PROJECT_ROOT;

module.exports = {
  ACTIVE_PROJECT,
  DEFAULT_ENTERPRISE_ID,
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  DROP_ROOT,
  PROJECT_ID,
  PROJECT_NAME,
  PROJECT_ROOT,
  getActiveProject,
  getProject,
  getRegisteredProjects,
  parseProjectsJson,
  resolveProjectRoot
};
