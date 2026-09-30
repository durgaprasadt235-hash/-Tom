const path = require("path");
const { getWorkspaceRoot, getWorkspaceName } = require("../../agent");

// TOM is intentionally single-project: the configured workspace root is the
// only project. The id stays stable ("drop") so existing bridge routes,
// sessions, and clients keep working unchanged.
const DEFAULT_PROJECT_ID = "drop";

const PROJECTS = Object.freeze({
  [DEFAULT_PROJECT_ID]: Object.freeze({
    id: DEFAULT_PROJECT_ID,
    enterpriseId: "local-enterprise",
    name: getWorkspaceName(),
    root: getWorkspaceRoot()
  })
});

function getProject(projectId) {
  if (typeof projectId !== "string") return null;
  return PROJECTS[projectId] || null;
}

function validateProjectId(projectId) {
  return getProject(projectId) !== null;
}

module.exports = { getProject, validateProjectId, DEFAULT_PROJECT_ID };
