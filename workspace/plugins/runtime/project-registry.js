const { getOperationWorkspaceContext } = require("../../tools/workspace-root");

// TOM is intentionally single-project: the configured workspace root is the
// only project. The id stays stable ("drop") so existing bridge routes,
// sessions, and clients keep working unchanged.
const DEFAULT_PROJECT_ID = "drop";

function getProject(projectId) {
  if (projectId !== DEFAULT_PROJECT_ID) return null;
  const context = getOperationWorkspaceContext();
  return Object.freeze({
    id: DEFAULT_PROJECT_ID,
    enterpriseId: "local-enterprise",
    name: context.name,
    root: context.root
  });
}

function validateProjectId(projectId) {
  return getProject(projectId) !== null;
}

module.exports = { getProject, validateProjectId, DEFAULT_PROJECT_ID };
