// Governed project onboarding for TOM.
//
// Users either connect an existing project folder from their file storage
// or ask TOM to create a new project folder under a parent folder they
// choose. TOM validates the filesystem target, registers the project as a
// durable record, activates it, and audits the registration. File access
// after registration still goes through agent.js boundary enforcement.
const fs = require("node:fs");
const path = require("node:path");
const contracts = require("./contracts");
const persistence = require("./persistence");
const projectRegistry = require("../plugins/runtime/project-registry");

const BLOCKED_FOLDER_NAMES = new Set([".git", ".env", "node_modules", ".vercel", ".next", "dist", "build", "coverage"]);

function cleanString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function slugify(value) {
  const slug = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "project";
}

function uniqueProjectId(preferred, rootPath) {
  const base = slugify(preferred || path.basename(rootPath));
  let candidate = base;
  let suffix = 2;
  while (true) {
    const existing = projectRegistry.getProject(candidate);
    if (!existing || existing.root === rootPath) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}

function validateDirectory(inputPath, label) {
  const value = cleanString(inputPath);
  if (!value) throw new Error(`${label} is required`);
  if (!path.isAbsolute(value)) throw new Error(`${label} must be an absolute path`);
  const resolved = path.resolve(value);
  if (resolved === path.parse(resolved).root) throw new Error(`${label} cannot be the filesystem root`);
  let stat;
  try { stat = fs.statSync(resolved); } catch { throw new Error(`${label} does not exist`); }
  if (!stat.isDirectory()) throw new Error(`${label} must be a directory`);
  return fs.realpathSync(resolved);
}

function registerProject({ id, name, rootPath, source }) {
  const projectId = uniqueProjectId(id || name, rootPath);
  const projectName = cleanString(name) || path.basename(rootPath) || projectId;
  const project = contracts.makeProject({ id: projectId, name: projectName, rootPath });
  persistence.projects.upsert(project);
  const active = projectRegistry.setActiveProject(project.id);
  try {
    persistence.audit.append({
      event: "project.registered",
      entityType: "project",
      entityId: project.id,
      detail: { source, name: project.name }
    });
  } catch { /* audit is additive; registration already persisted */ }
  return active;
}

function connectExistingProject({ rootPath, name = null, id = null } = {}) {
  const resolvedRoot = validateDirectory(rootPath, "Project folder");
  return registerProject({ id, name, rootPath: resolvedRoot, source: "connect_existing" });
}

function validateFolderName(folderName) {
  const value = cleanString(folderName);
  if (!value) throw new Error("Folder name is required");
  if (value === "." || value === ".." || value.includes("/") || value.includes("\\")) {
    throw new Error("Folder name must be a single folder name");
  }
  if (BLOCKED_FOLDER_NAMES.has(value) || value.startsWith(".env.")) {
    throw new Error("Folder name is blocked");
  }
  return value;
}

function createProjectFolder({ parentPath, folderName, name = null, id = null } = {}) {
  const parent = validateDirectory(parentPath, "Parent folder");
  const folder = validateFolderName(folderName);
  const rootPath = path.join(parent, folder);
  if (fs.existsSync(rootPath)) throw new Error("Project folder already exists");
  fs.mkdirSync(rootPath);
  return registerProject({ id, name: cleanString(name) || folder, rootPath: fs.realpathSync(rootPath), source: "create_folder" });
}

function activateProject(projectId) {
  const project = projectRegistry.setActiveProject(projectId);
  try {
    persistence.audit.append({ event: "project.activated", entityType: "project", entityId: project.id, detail: { name: project.name } });
  } catch { /* audit is additive */ }
  return project;
}

function listProjects() {
  const active = projectRegistry.getActiveProject();
  return {
    activeProjectId: active.id,
    projects: projectRegistry.listProjects().map((project) => ({
      id: project.id,
      name: project.name,
      rootPath: project.root,
      active: project.id === active.id
    }))
  };
}

module.exports = { connectExistingProject, createProjectFolder, activateProject, listProjects, slugify, validateFolderName };
