const projectConfig = require("../../tools/project-config");
const persistence = require("../../tools/persistence");

const ACTIVE_PROJECT_SETTING = "active_project_id";

function normalizePersistedProject(project) {
  if (!project) return null;
  return Object.freeze({
    id: project.id,
    enterpriseId: projectConfig.DEFAULT_ENTERPRISE_ID,
    name: project.name,
    root: project.rootPath,
    rootPath: project.rootPath,
    createdAt: project.createdAt || null
  });
}

function listProjects() {
  const byId = new Map();
  for (const project of projectConfig.getRegisteredProjects()) byId.set(project.id, project);
  try {
    for (const project of persistence.projects.list()) {
      const normalized = normalizePersistedProject(project);
      if (normalized) byId.set(normalized.id, normalized);
    }
  } catch { /* env registration remains available if persistence is unavailable */ }
  return Object.freeze([...byId.values()]);
}

function getProject(projectId) {
  if (typeof projectId !== "string") return null;
  return listProjects().find((project) => project.id === projectId) || null;
}

function getActiveProject() {
  let activeId = null;
  try { activeId = persistence.settings.get(ACTIVE_PROJECT_SETTING); } catch { activeId = null; }
  return (activeId && getProject(activeId)) || projectConfig.getActiveProject();
}

function setActiveProject(projectId) {
  const project = getProject(projectId);
  if (!project) throw new Error("project_not_found");
  persistence.settings.set(ACTIVE_PROJECT_SETTING, project.id);
  return project;
}

function validateProjectId(projectId) {
  return getProject(projectId) !== null;
}

module.exports = { ACTIVE_PROJECT_SETTING, getProject, listProjects, getActiveProject, setActiveProject, validateProjectId };
