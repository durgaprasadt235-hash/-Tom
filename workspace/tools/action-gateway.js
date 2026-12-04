// Tom Action Gateway - central registry for controlled read-only execution.
const gitTool = require("./git-tool");
const pluginManager = require("../plugins/runtime/plugin-manager");
const vscodeBridge = require("../plugins/vscode/vscode-bridge");
const activityTracker = require("../plugins/runtime/activity-tracker");
const { createRuntimeGateway, TOOLS: RUNTIME_TOOLS } = require("./runtime-controller");
const projectRegistry = require("../plugins/runtime/project-registry");

// Trusted application configuration (same class as PORT / TOM_ATTACHMENT_DIR):
// black-box acceptance runs boot the REAL managed service on a free fixture
// port instead of a hard-coded 5173. Tool arguments and model output can
// never reach this — it is factory config, validated once at startup.
function configuredWebPort() {
  const raw = process.env.TOM_RUNTIME_WEB_PORT;
  if (raw === undefined || raw === "") return 5173;
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) {
    throw new Error("TOM_RUNTIME_WEB_PORT must be an integer between 1024 and 65535");
  }
  return port;
}

function activeProject() {
  return projectRegistry.getActiveProject();
}

function activeProjectId() {
  return activeProject().id;
}

const runtimeGateways = new Map();
function getRuntimeGateway() {
  const project = activeProject();
  const port = configuredWebPort();
  const key = `${project.id}:${project.root}:${port}`;
  if (!runtimeGateways.has(key)) {
    runtimeGateways.set(key, createRuntimeGateway({
      root: project.root,
      projectId: project.id,
      services: { web: { cwd: "web", host: "localhost", port, healthPath: "/" } }
    }));
  }
  return runtimeGateways.get(key);
}

const STATIC_TOOLS = {
  "git.status": { name: "git.status", description: "Get the status of the authorized project repository", capability: "repository.status", riskLevel: "read", handler: gitTool.status },
  "git.branch": { name: "git.branch", description: "List branches in the authorized project repository", capability: "repository.branch", riskLevel: "read", handler: gitTool.branch },
  "git.log": { name: "git.log", description: "Get commit history of the authorized project repository", capability: "repository.log", riskLevel: "read", handler: gitTool.log },
  "git.diff": { name: "git.diff", description: "Show file differences in the authorized project repository", capability: "repository.diff", riskLevel: "read", handler: gitTool.diff },

};

const VSCODE_TOOLS = {
  "vscode.workspace.info": { name: "vscode.workspace.info", description: "Describe the authorized VS Code workspace", capability: "vscode.workspace.info", riskLevel: "read", handler: () => vscodeBridge.workspaceInfo(activeProjectId()) },
  "vscode.workspace.tree": { name: "vscode.workspace.tree", description: "List the safe authorized project tree", capability: "vscode.workspace.tree", riskLevel: "read", handler: () => vscodeBridge.workspaceTree(activeProjectId()) },
  "vscode.workspace.search": { name: "vscode.workspace.search", description: "Search authorized project files for implementation terms", capability: "vscode.workspace.search", riskLevel: "read", requiresArgs: true, handler: (args) => vscodeBridge.searchWorkspace(activeProjectId(), args && args.query) },
  "vscode.file.active": { name: "vscode.file.active", description: "Get the active authorized VS Code file if available", capability: "vscode.file.active", riskLevel: "read", handler: () => vscodeBridge.activeFile(activeProjectId()) },
  "vscode.diagnostics": { name: "vscode.diagnostics", description: "Get diagnostics reported by the local VS Code bridge", capability: "vscode.diagnostics", riskLevel: "read", handler: () => vscodeBridge.diagnostics(activeProjectId()) },
  "vscode.file.changes": { name: "vscode.file.changes", description: "Get recent authorized file-save events reported by the local VS Code bridge", capability: "vscode.file.changes", riskLevel: "read", handler: () => vscodeBridge.fileChanges(activeProjectId()) },
  "vscode.file.read": {
    name: "vscode.file.read",
    description: "Read an authorized project source file (read-only, 1 MB limit)",
    capability: "vscode.file.read",
    riskLevel: "read",
    requiresArgs: true,
    handler: (args) => {
      if (!args || typeof args.path !== "string") {
        throw new Error("A 'path' argument (string) is required");
      }
      return vscodeBridge.readFile(activeProjectId(), args.path);
    }
  },
  "vscode.file.propose_edit": {
    name: "vscode.file.propose_edit",
    description: "Propose a minimal, validated patch to an authorized project file for human approval (does not write)",
    capability: "vscode.file.propose_edit",
    riskLevel: "read",
    requiresArgs: true,
    handler: (args) => {
      if (!args || typeof args.path !== "string") {
        throw new Error("A 'path' argument (string) is required");
      }
      if (!Array.isArray(args.edits)) {
        throw new Error("An 'edits' argument (array) is required");
      }
      return vscodeBridge.proposeEdit(activeProjectId(), args.path, args.edits, args.verification || null);
    }
  },
  "vscode.file.apply_edit": {
    name: "vscode.file.apply_edit",
    description: "Apply a previously approved, single-use edit to an authorized project file",
    capability: "vscode.file.apply_edit",
    // Narrow, explicit exception to the read-only gate below: this is the
    // only tool with this risk level, and its handler refuses to write
    // anything without a valid, unused, unexpired, path-matching approval.
    riskLevel: "approved_write",
    requiresArgs: true,
    handler: (args) => {
      if (!args || typeof args.approvalId !== "string") {
        throw new Error("An 'approvalId' argument (string) is required");
      }
      if (typeof args.path !== "string") {
        throw new Error("A 'path' argument (string) is required");
      }
      return vscodeBridge.applyEdit(activeProjectId(), args.approvalId, args.path);
    }
  }
};

function vscodeExecutable() {
  const state = pluginManager.getPluginStatus(activeProjectId(), "vscode");
  return state.installed && state.enabled && vscodeBridge.getConnection(activeProjectId()).connected;
}

function currentRegistry() {
  return vscodeExecutable() ? { ...STATIC_TOOLS, ...VSCODE_TOOLS } : STATIC_TOOLS;
}

function getRegisteredTools(capabilityFilter = null) {
  return [...Object.values(currentRegistry()), ...getRuntimeGateway().getRegisteredTools()]
    .filter((tool) => !capabilityFilter || tool.capability === capabilityFilter)
    .map(({ name, description, capability, riskLevel }) => ({ name, description, capability, riskLevel }));
}

async function executeTool(toolName, args, context = {}) {
  if (RUNTIME_TOOLS.includes(toolName)) return getRuntimeGateway().executeTool(toolName, args, context);
  if (typeof toolName !== "string" || !Object.hasOwn(currentRegistry(), toolName)) {
    return { success: false, tool: toolName, error: "Tool not found or unavailable" };
  }
  const tool = currentRegistry()[toolName];
  if (!tool) return { success: false, tool: toolName, error: `Tool not found or unavailable: ${toolName}` };
  // Read-only by default. "approved_write" is a narrow, explicit exception
  // used only by vscode.file.apply_edit, which itself refuses to write
  // without a valid single-use approval. No other risk level is permitted.
  if (tool.riskLevel !== "read" && tool.riskLevel !== "approved_write") {
    return { success: false, tool: toolName, error: `Tool not allowed: ${toolName}` };
  }
  // Only pass validated, plain-object args through; tool handlers that don't
  // declare requiresArgs ignore whatever is passed and remain zero-argument.
  const safeArgs = tool.requiresArgs && args && typeof args === "object" ? args : undefined;
  const isVSCodeTool = toolName.startsWith("vscode.");
  const operationId = isVSCodeTool
    ? activityTracker.start({ projectId: activeProjectId(), pluginId: "vscode", capability: tool.capability })
    : null;
  try {
    const result = { success: true, tool: toolName, data: await tool.handler(safeArgs) };
    if (operationId) activityTracker.complete(operationId);
    return result;
  } catch (error) {
    if (operationId) activityTracker.fail(operationId);
    return { success: false, tool: toolName, error: error.message || "Unknown error occurred" };
  }
}

// Task-control plane passthroughs: Stop cancels task-bound approvals and
// terminates TOM-owned commands without creating a new approval.
function cancelTaskApprovals(taskId) {
  return [...new Set([...runtimeGateways.values(), getRuntimeGateway()])].flatMap((gateway) => gateway.cancelTaskApprovals(taskId));
}

function cancelOwnedExecution(executionId) {
  return getRuntimeGateway().cancelOwnedExecution(executionId);
}

function openApp() {
  return getRuntimeGateway().getBrowserTarget();
}

function getBrowserTarget() {
  return getRuntimeGateway().getBrowserTarget();
}

module.exports = { getRegisteredTools, executeTool, cancelTaskApprovals, cancelOwnedExecution, openApp, getBrowserTarget, activityTracker, shutdown: async () => { await Promise.all([...runtimeGateways.values()].map((gateway) => gateway.shutdown())); } };

