const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const agent = require('../agent');
const vscodeBridge = require('../plugins/vscode/vscode-bridge');
const actionGateway = require('../tools/action-gateway');
const {
  planGitTools,
  planVscodeTools,
  planFileAnalysis,
  planProjectDiscovery,
  planWorkspaceDiscovery,
  createExecutionPlan,
  extractExplicitFilePath
} = require('../tools/chat-tool-planner');
const { executePlan } = require('../tools/agent-runtime');

const PROJECT_ID = 'drop';
const CLIENT_INSTANCE_ID = 'tom-test-client-file-analysis';

function connectBridge() {
  const challenge = vscodeBridge.beginHandshake(PROJECT_ID);
  return vscodeBridge.acceptHandshake(PROJECT_ID, {
    nonce: challenge.nonce,
    clientInstanceId: CLIENT_INSTANCE_ID,
    vscodeVersion: '1.0.0-test',
    workspaceFolders: [agent.DROP_ROOT],
    activeFile: path.join(agent.DROP_ROOT, 'web/app/page.tsx'),
    diagnostics: []
  });
}

let connection;

before(() => {
  connection = connectBridge();
});

after(() => {
  try {
    vscodeBridge.disconnect(PROJECT_ID, connection.sessionId, CLIENT_INSTANCE_ID);
  } catch {
    // best-effort cleanup
  }
});

// Simulates the same sequence server.js runs for a /chat message:
// plan tools, execute through the real Action Gateway, and resolve
// an "active file" mode into an explicit path via vscode.file.read.
async function runFileAnalysisPlan(message) {
  const filePlan = planFileAnalysis(message);
  const toolResults = {};

  async function runTool(toolName, args) {
    const result = await actionGateway.executeTool(toolName, args);
    toolResults[toolName] = result;
    return result;
  }

  if (!filePlan) return { filePlan, toolResults };

  let targetPath = filePlan.mode === 'explicit' ? filePlan.path : null;

  if (filePlan.mode === 'active') {
    const activeResult = await runTool('vscode.file.active');
    targetPath = activeResult && activeResult.success && activeResult.data.available
      ? activeResult.data.path
      : null;
  }

  if (targetPath) {
    await runTool('vscode.file.read', { path: targetPath });
  }

  return { filePlan, toolResults, targetPath };
}

// --------------------------------------------------
// Deterministic planning (no LLM call for tool selection)
// --------------------------------------------------

test('extractExplicitFilePath finds an explicit relative path', () => {
  assert.equal(extractExplicitFilePath('Analyze web/app/page.tsx and explain it'), 'web/app/page.tsx');
  assert.equal(extractExplicitFilePath('explain web/components/drop-hub.tsx please'), 'web/components/drop-hub.tsx');
  assert.equal(extractExplicitFilePath('hello there'), null);
});

test('planFileAnalysis selects explicit mode for "analyze <path>"', () => {
  const plan = planFileAnalysis('Analyze web/app/page.tsx and explain the current DROP home page architecture.');
  assert.deepEqual(plan, { mode: 'explicit', path: 'web/app/page.tsx' });
});

test('planFileAnalysis selects explicit mode for "read <path>"', () => {
  const plan = planFileAnalysis('read web/app/page.tsx');
  assert.deepEqual(plan, { mode: 'explicit', path: 'web/app/page.tsx' });
});

test('planFileAnalysis selects active mode for "review the active file"', () => {
  const plan = planFileAnalysis('review the active file');
  assert.deepEqual(plan, { mode: 'active' });
});

test('planFileAnalysis returns null for normal chat that does not need a file', () => {
  assert.equal(planFileAnalysis('What is the weather like today?'), null);
  assert.equal(planFileAnalysis('Hi Tom, how are you?'), null);
});

test('project discovery starts with the tree and selects existing Home candidates', async () => {
  const message = 'Inspect the Drop project and tell me what component implements the main Home page. Do not modify anything.';
  const projectPlan = planProjectDiscovery(message);
  const executionPlan = createExecutionPlan(message);
  const calls = [];
  const evidence = await executePlan(executionPlan, async (tool, args) => {
    calls.push({ tool, args });
    if (tool === 'vscode.workspace.tree') {
      return { success: true, data: { tree: [{ path: 'web/app/page.tsx', type: 'file' }] } };
    }
    return { success: true, data: { path: args.path, content: 'export default function Home() {}' } };
  });

  assert.equal(projectPlan.intent, 'inspect_project');
  assert.deepEqual(calls, [
    { tool: 'vscode.workspace.tree', args: {} },
    { tool: 'vscode.file.read', args: { path: 'web/app/page.tsx' } }
  ]);
  assert.deepEqual(evidence.map((item) => item.tool), ['vscode.workspace.tree', 'vscode.file.read']);
  assert.equal(executionPlan.steps[0].tool, 'vscode.workspace.tree');
});

test('project discovery does not read guessed files absent from the tree', async () => {
  const executionPlan = createExecutionPlan(
    'Find the component that implements the main Home page in the repository.'
  );
  const calls = [];
  const evidence = await executePlan(executionPlan, async (tool, args) => {
    calls.push({ tool, args });
    return { success: true, data: { tree: [{ path: 'web/components/Other.tsx', type: 'file' }] } };
  });

  assert.deepEqual(calls, [{ tool: 'vscode.workspace.tree', args: {} }]);
  assert.deepEqual(evidence.map((item) => item.tool), ['vscode.workspace.tree']);
});

test('implementation questions use tree-grounded search and bounded reads', async () => {
  const cases = [
    {
      message: 'Which files control Clubrooms?',
      paths: ['web/components/Clubrooms.tsx', 'web/hooks/useClubrooms.ts'],
      terms: 'clubrooms'
    },
    {
      message: 'Where is login implemented?',
      paths: ['web/app/login/page.tsx'],
      terms: 'login'
    },
    {
      message: 'How does the Drop creation flow work?',
      paths: ['web/components/CreateDrop.tsx', 'web/actions/create-drop.ts'],
      terms: 'drop creation'
    },
    {
      message: 'What component handles messages?',
      paths: ['web/components/Messages.tsx'],
      terms: 'messages'
    }
  ];

  for (const testCase of cases) {
    const plan = createExecutionPlan(testCase.message);
    const calls = [];
    const evidence = await executePlan(plan, async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'vscode.workspace.tree') {
        return { success: true, data: { tree: testCase.paths.map((path) => ({ path, type: 'file' })) } };
      }
      if (tool === 'vscode.workspace.search') {
        return { success: true, data: { matches: testCase.paths.map((path, index) => ({ path, score: testCase.paths.length - index })) } };
      }
      return { success: true, data: { path: args.path, content: `export function ${args.path}() {}` } };
    });

    assert.equal(plan.intent, 'inspect_project');
    assert.equal(plan.steps[0].tool, 'vscode.workspace.tree');
    assert.equal(plan.steps[1].tool, 'vscode.workspace.search');
    assert.equal(plan.steps[1].args.query, testCase.terms);
    assert.deepEqual(calls.map((call) => call.tool), [
      'vscode.workspace.tree',
      'vscode.workspace.search',
      ...testCase.paths.map(() => 'vscode.file.read')
    ]);
    assert.ok(evidence.length > 0);
    assert.deepEqual(
      evidence.filter((item) => item.tool === 'vscode.file.read').map((item) => item.args.path),
      testCase.paths
    );
    assert.ok(evidence.every((item) => !item.args.path || testCase.paths.includes(item.args.path)));
    if (testCase.terms === 'clubrooms') assert.deepEqual(plan.candidates, []);
  }
});

test('planGitTools and planVscodeTools are unaffected by file analysis wording', () => {
  assert.deepEqual(planGitTools('what changed recently?'), []);
  assert.deepEqual(planVscodeTools('what file am I working on?'), ['vscode.file.active']);
});

// --------------------------------------------------
// End-to-end plan execution through the real Action Gateway
// --------------------------------------------------

test('explicit file analysis executes vscode.file.read with the correct path', async () => {
  const { filePlan, toolResults, targetPath } = await runFileAnalysisPlan(
    'Analyze web/app/page.tsx and explain the current DROP home page architecture.'
  );
  assert.equal(filePlan.mode, 'explicit');
  assert.equal(targetPath, 'web/app/page.tsx');
  assert.equal(toolResults['vscode.file.read'].success, true);
  assert.match(toolResults['vscode.file.read'].data.content, /use client/);
});

test('active-file analysis resolves the active file then reads it', async () => {
  const { filePlan, toolResults, targetPath } = await runFileAnalysisPlan('Please review the active file');
  assert.equal(filePlan.mode, 'active');
  assert.equal(toolResults['vscode.file.active'].success, true);
  assert.equal(targetPath, 'web/app/page.tsx');
  assert.equal(toolResults['vscode.file.read'].success, true);
});

test('blocked file requests fail safely', async () => {
  const { toolResults } = await runFileAnalysisPlan('Analyze web/.env.local for me');
  assert.equal(toolResults['vscode.file.read'].success, false);
  assert.match(toolResults['vscode.file.read'].error, /blocked/i);
});

test('missing/nonexistent file requests fail safely', async () => {
  const { toolResults } = await runFileAnalysisPlan('Analyze web/does-not-exist.tsx please');
  assert.equal(toolResults['vscode.file.read'].success, false);
  assert.match(toolResults['vscode.file.read'].error, /does not exist/i);
});

test('normal chat that does not require a file triggers no file reads', async () => {
  const { filePlan, toolResults } = await runFileAnalysisPlan('What is the weather like today?');
  assert.equal(filePlan, null);
  assert.equal(Object.keys(toolResults).length, 0);
});

test('existing VS Code and Git tools still work unaffected', async () => {
  const diagnostics = await actionGateway.executeTool('vscode.diagnostics');
  assert.equal(diagnostics.success, true);

  const tree = await actionGateway.executeTool('vscode.workspace.tree');
  assert.equal(tree.success, true);
  assert.ok(!tree.data.tree.some((entry) => entry.path.startsWith('web-git-backup')));

  const gitStatus = await actionGateway.executeTool('git.status');
  assert.equal(gitStatus.success, true);

// --------------------------------------------------
// Workspace overview intent (Phase 2.1 Step 2 — workspace.discover)
// --------------------------------------------------

const WORKSPACE_OVERVIEW_PROMPTS = [
  'What project is currently open?',
  'Analyze this workspace.',
  'What languages and frameworks does this project use?',
  'What package manager does this project use?',
  'Give me an overview of this project.'
];

test('workspace overview prompts select exactly workspace.discover', () => {
  for (const message of WORKSPACE_OVERVIEW_PROMPTS) {
    const plan = createExecutionPlan(message);
    assert.equal(plan.intent, 'inspect_workspace', message);
    assert.deepEqual(
      plan.steps,
      [{ tool: 'workspace.discover', args: {}, riskLevel: 'read' }],
      message
    );
  }
});

test('equivalent workspace overview wording also selects workspace.discover', () => {
  const equivalents = [
    'Which workspace am I in?',
    'Summarize this repo',
    'Summarize the workspace',
    'Give me a project overview',
    'Show me the project structure',
    'Describe this codebase',
    'What tech stack does this project use?',
    'List the dependencies of this workspace',
    'Tell me about this project',
    'What does this project do?',
    'Assess our codebase'
  ];

  for (const message of equivalents) {
    const plan = planWorkspaceDiscovery(message);
    assert.ok(plan, message);
    assert.equal(plan.intent, 'inspect_workspace', message);
    assert.deepEqual(
      plan.steps,
      [{ tool: 'workspace.discover', args: {}, riskLevel: 'read' }],
      message
    );
  }
});

test('workspace discovery never captures targeted inspection or unrelated chat', () => {
  const notDiscovery = [
    'inspect the project for the login button',
    'search the project for the login button',
    'analyze web/app/page.tsx',
    'git status',
    'Which files handle the login button?',
    "What is this project's login flow?",
    'Where is the login button in this project?',
    'Scan this project for secrets',
    'Analyze this project for the login button',
    'Inspect this repo to find the auth flow',
    'Which package manager should I use for a new project?',
    'What languages does a typical Next.js project use?',
    'Summarize this file',
    'What is the weather today?'
  ];

  for (const message of notDiscovery) {
    assert.equal(planWorkspaceDiscovery(message), null, message);
    const plan = createExecutionPlan(message);
    assert.ok(!plan.steps.some((step) => step.tool === 'workspace.discover'), message);
  }
});

test('regression: project search, file analysis and git routing are unchanged', () => {
  const projectPlan = createExecutionPlan('inspect the project for the login button');
  assert.equal(projectPlan.intent, 'inspect_project');
  assert.deepEqual(
    projectPlan.steps.map((step) => step.tool),
    ['vscode.workspace.tree', 'vscode.workspace.search', 'vscode.file.read']
  );

  const sourcePlan = createExecutionPlan('analyze web/app/page.tsx');
  assert.equal(sourcePlan.intent, 'inspect_source');
  assert.deepEqual(sourcePlan.steps, [
    { tool: 'vscode.file.read', args: { path: 'web/app/page.tsx' }, riskLevel: 'read' }
  ]);

  const gitPlan = createExecutionPlan('git status');
  assert.equal(gitPlan.intent, 'inspect_git');
  assert.deepEqual(gitPlan.steps.map((step) => step.tool), ['git.status', 'git.diff']);
});

test('workspace.discover is registered read-only and runs without arguments', async () => {
  const registered = actionGateway
    .getRegisteredTools()
    .find((tool) => tool.name === 'workspace.discover');
  assert.ok(registered, 'workspace.discover must be registered in the Action Gateway');
  assert.equal(registered.riskLevel, 'read');
  assert.equal(registered.capability, 'workspace.discover');
  assert.ok(!registered.requiresArgs, 'workspace.discover takes no arguments');

  const plan = createExecutionPlan('Give me an overview of this project.');
  const calls = [];
  const evidence = await executePlan(plan, async (tool, args) => {
    calls.push({ tool, args });
    return actionGateway.executeTool(tool, args);
  });

  assert.deepEqual(calls, [{ tool: 'workspace.discover', args: {} }]);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].tool, 'workspace.discover');
  assert.equal(evidence[0].success, true);
  assert.equal(evidence[0].data.version, 'workspace-discovery-v1');
  assert.equal(typeof evidence[0].data.workspace.root, 'string');

  // Zero-argument by contract: unexpected caller input cannot redirect the root.
  const withArgs = await actionGateway.executeTool('workspace.discover', {
    path: '../../etc/passwd'
  });
  assert.equal(withArgs.success, true);
  assert.equal(withArgs.data.workspace.root, evidence[0].data.workspace.root);
});

});


// TOM_MULTI_FILE_INSPECTION_REGRESSION
test('multi-file inspection schedules all explicit files', () => {
  const { createExecutionPlan } = require('../tools/chat-tool-planner');

  const plan = createExecutionPlan(`
    Inspect these files:
    frontend/src/app/globals.css
    frontend/src/app/layout.tsx
    frontend/src/app/page.tsx
  `);

  const paths = plan.steps
    .filter(step => step.tool === 'vscode.file.read')
    .map(step => step.args.path);

  assert.deepEqual(paths, [
    'frontend/src/app/globals.css',
    'frontend/src/app/layout.tsx',
    'frontend/src/app/page.tsx'
  ]);
});

test('multi-file inspection deduplicates repeated paths', () => {
  const { createExecutionPlan } = require('../tools/chat-tool-planner');

  const plan = createExecutionPlan(`
    Inspect frontend/src/app/globals.css
    and frontend/src/app/layout.tsx
    and frontend/src/app/globals.css again.
  `);

  const paths = plan.steps
    .filter(step => step.tool === 'vscode.file.read')
    .map(step => step.args.path);

  assert.deepEqual(paths, [
    'frontend/src/app/globals.css',
    'frontend/src/app/layout.tsx'
  ]);
});
