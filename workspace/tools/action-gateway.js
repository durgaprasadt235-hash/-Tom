// Tom Action Gateway - central registry for controlled read-only execution.
const gitTool = require("./git-tool");
const workspaceDiscovery = require("./workspace-discovery");
const pluginManager = require("../plugins/runtime/plugin-manager");
const vscodeBridge = require("../plugins/vscode/vscode-bridge");
const activityTracker = require("../plugins/runtime/activity-tracker");
const { createRuntimeGateway, TOOLS: RUNTIME_TOOLS } = require("./runtime-controller");
const workspaceRoot = require("./workspace-root");
const agent = require("../agent");
const editApprovalStore = require("./edit-approval-store");
const { DEFAULT_PROJECT_ID } = require("../plugins/runtime/project-registry");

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

function createWorkspaceRuntime(context) {
  return createRuntimeGateway({
    root: context.root,
    projectId: DEFAULT_PROJECT_ID,
    services: { web: { cwd: "web", host: "localhost", port: configuredWebPort(), healthPath: "/" } }
  });
}

// Governed directory listing: immediate children of an authorized workspace
// directory, with the same path-validation/blocked-name/blocked-extension
// boundaries that back /project and /file.
function listProjectDirectoryHandler(relativePath) {
  if (typeof relativePath !== "string") {
    throw new Error("A valid directory path is required");
  }
  return agent.listProjectDirectory(relativePath);
}

let runtimeGateway = createWorkspaceRuntime(workspaceRoot.getWorkspaceContext());
let transitioning = false;
let inFlight = 0;
let idleWaiters = [];

function releaseOperation() {
  inFlight -= 1;
  if (inFlight === 0) {
    const waiters = idleWaiters;
    idleWaiters = [];
    waiters.forEach((resolve) => resolve());
  }
}

function waitForOperationsToDrain() {
  if (inFlight === 0) return Promise.resolve();
  return new Promise((resolve) => idleWaiters.push(resolve));
}

function beginOperation(toolName) {
  const operationContext = workspaceRoot.getOperationWorkspaceContext();
  if (transitioning) return { error: "Workspace transition in progress" };
  if (operationContext.generation !== workspaceRoot.getWorkspaceContext().generation) {
    return { error: "Workspace changed; start a new task" };
  }
  inFlight += 1;
  return { runtime: runtimeGateway, context: operationContext, toolName };
}

async function transitionWorkspace({ next }) {
  transitioning = true;
  try {
    await waitForOperationsToDrain();

    // Construct the replacement before disturbing the current gateway.
    const replacement = createWorkspaceRuntime(next);
    await runtimeGateway.shutdown();
    editApprovalStore.invalidateWorkspaceApprovals();
    vscodeBridge.invalidateProject(VSCODE_PROJECT_ID);
    runtimeGateway = replacement;
  } finally {
    transitioning = false;
  }
}

workspaceRoot.registerActivationCoordinator(transitionWorkspace);

function activateWorkspace(candidate) {
  return workspaceRoot.activateWorkspace(candidate);
}

// Single configured workspace project; the id is the stable registry key.
const VSCODE_PROJECT_ID = DEFAULT_PROJECT_ID;

const STATIC_TOOLS = {
  "git.status": { name: "git.status", description: "Get the status of the authorized workspace repository", capability: "repository.status", riskLevel: "read", handler: gitTool.status },
  "git.branch": { name: "git.branch", description: "List branches in the authorized workspace repository", capability: "repository.branch", riskLevel: "read", handler: gitTool.branch },
  "git.log": { name: "git.log", description: "Get commit history of the authorized workspace repository", capability: "repository.log", riskLevel: "read", handler: gitTool.log },
  "git.diff": { name: "git.diff", description: "Show file differences in the authorized workspace repository", capability: "repository.diff", riskLevel: "read", handler: gitTool.diff },

  // Read-only, bridge-independent workspace structure discovery. Reuses the
  // bounded workspace tree reader and the read-only Git tool; writes nothing.
  "workspace.discover": { name: "workspace.discover", description: "Discover the authorized workspace: identity, repository state, manifests, languages, frameworks, package managers and bounded composition evidence", capability: "workspace.discover", riskLevel: "read", handler: () => workspaceDiscovery.discoverWorkspace() },
  "workspace.list": {
    name: "workspace.list",
    description: "List immediate children of an authorized directory (lazy, governed)",
    capability: "workspace.list",
    riskLevel: "read",
    requiresArgs: true,
    handler: (args) => {
      if (!args || typeof args.path !== "string") {
        throw new Error("A 'path' argument (string) is required");
      }
      return listProjectDirectoryHandler(args.path);
    }
  }
};

const VSCODE_TOOLS = {
  "vscode.workspace.info": { name: "vscode.workspace.info", description: "Describe the authorized VS Code workspace", capability: "vscode.workspace.info", riskLevel: "read", handler: () => vscodeBridge.workspaceInfo(VSCODE_PROJECT_ID) },
  "vscode.workspace.tree": { name: "vscode.workspace.tree", description: "List the safe authorized project tree", capability: "vscode.workspace.tree", riskLevel: "read", handler: () => vscodeBridge.workspaceTree(VSCODE_PROJECT_ID) },
  "vscode.workspace.search": { name: "vscode.workspace.search", description: "Search authorized project files for implementation terms", capability: "vscode.workspace.search", riskLevel: "read", requiresArgs: true, handler: (args) => vscodeBridge.searchWorkspace(VSCODE_PROJECT_ID, args && args.query) },
  "vscode.file.active": { name: "vscode.file.active", description: "Get the active authorized VS Code file if available", capability: "vscode.file.active", riskLevel: "read", handler: () => vscodeBridge.activeFile(VSCODE_PROJECT_ID) },
  "vscode.diagnostics": { name: "vscode.diagnostics", description: "Get diagnostics reported by the local VS Code bridge", capability: "vscode.diagnostics", riskLevel: "read", handler: () => vscodeBridge.diagnostics(VSCODE_PROJECT_ID) },
  "vscode.file.changes": { name: "vscode.file.changes", description: "Get recent authorized file-save events reported by the local VS Code bridge", capability: "vscode.file.changes", riskLevel: "read", handler: () => vscodeBridge.fileChanges(VSCODE_PROJECT_ID) },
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
      return vscodeBridge.readFile(VSCODE_PROJECT_ID, args.path);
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
      return vscodeBridge.proposeEdit(VSCODE_PROJECT_ID, args.path, args.edits, args.verification || null);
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
      return vscodeBridge.applyEdit(VSCODE_PROJECT_ID, args.approvalId, args.path);
    }
  }
};

function vscodeExecutable() {
  const state = pluginManager.getPluginStatus(VSCODE_PROJECT_ID, "vscode");
  return state.installed && state.enabled && vscodeBridge.getConnection(VSCODE_PROJECT_ID).connected;
}

function currentRegistry() {
  return vscodeExecutable() ? { ...STATIC_TOOLS, ...VSCODE_TOOLS } : STATIC_TOOLS;
}

function getRegisteredTools(capabilityFilter = null) {
  return [...Object.values(currentRegistry()), ...runtimeGateway.getRegisteredTools()]
    .filter((tool) => !capabilityFilter || tool.capability === capabilityFilter)
    .map(({ name, description, capability, riskLevel }) => ({ name, description, capability, riskLevel }));
}

async function executeTool(toolName, args, context = {}) {
  const lease = beginOperation(toolName);
  if (lease.error) return { success: false, tool: toolName, error: lease.error };
  try {
    if (RUNTIME_TOOLS.includes(toolName)) return await lease.runtime.executeTool(toolName, args, context);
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
    const safeArgs = tool.requiresArgs && args && typeof args === "object" ? args : undefined;
    const isVSCodeTool = toolName.startsWith("vscode.");
    const operationId = isVSCodeTool
      ? activityTracker.start({ projectId: VSCODE_PROJECT_ID, pluginId: "vscode", capability: tool.capability })
      : null;
    try {
      const result = { success: true, tool: toolName, data: await tool.handler(safeArgs) };
      if (operationId) activityTracker.complete(operationId);
      return result;
    } catch (error) {
      if (operationId) activityTracker.fail(operationId);
      return { success: false, tool: toolName, error: error.message || "Unknown error occurred" };
    }
  } finally {
    releaseOperation();
  }
}

// Task-control plane passthroughs: Stop cancels task-bound approvals and
// terminates TOM-owned commands without creating a new approval.
function cancelTaskApprovals(taskId) {
  const lease = beginOperation("execution.cancelApprovals");
  if (lease.error) return [];
  try {
    return lease.runtime.cancelTaskApprovals(taskId);
  } finally {
    releaseOperation();
  }
}

async function cancelOwnedExecution(executionId) {
  const lease = beginOperation("terminal.cancel");
  if (lease.error) return { success: false, tool: "terminal.cancel", error: lease.error };
  try {
    return await lease.runtime.cancelOwnedExecution(executionId);
  } finally {
    releaseOperation();
  }
}

async function openApp() {
  return getBrowserTarget();
}

async function getBrowserTarget() {
  const lease = beginOperation("runtime.openApp");
  if (lease.error) return { available: false, reason: lease.error };
  try {
    return await lease.runtime.getBrowserTarget();
  } finally {
    releaseOperation();
  }
}

async function shutdown() {
  transitioning = true;
  await waitForOperationsToDrain();
  await runtimeGateway.shutdown();
}

module.exports = { getRegisteredTools, executeTool, activateWorkspace, cancelTaskApprovals, cancelOwnedExecution, openApp, getBrowserTarget, activityTracker, shutdown };

