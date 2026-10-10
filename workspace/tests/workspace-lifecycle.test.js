const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const previousRuntimePort = process.env.TOM_RUNTIME_WEB_PORT;
const freePortProbe = spawnSync(process.execPath, ['-e', [
  "const net = require('node:net');",
  "const server = net.createServer();",
  "server.listen(0, '127.0.0.1', () => { process.stdout.write(String(server.address().port)); server.close(); });"
].join('\n')], { encoding: 'utf8' });
if (freePortProbe.status !== 0) throw new Error(freePortProbe.stderr || 'Could not reserve a fixture runtime port');
process.env.TOM_RUNTIME_WEB_PORT = freePortProbe.stdout.trim();

const { app, startServer, taskStore } = require('../server');
const actionGateway = require('../tools/action-gateway');
const workspaceRoot = require('../tools/workspace-root');
const editApprovalStore = require('../tools/edit-approval-store');
const projectRegistry = require('../plugins/runtime/project-registry');
const vscodeBridge = require('../plugins/vscode/vscode-bridge');
const agent = require('../agent');
const gitTool = require('../tools/git-tool');

function makeWorkspace(name, { git = false } = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-e0-'));
  const root = path.join(parent, name);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'web'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', `${name}.txt`), `${name} workspace evidence\n`);
  fs.writeFileSync(path.join(root, 'web', 'package.json'), JSON.stringify({ scripts: { lint: 'node task.cjs', dev: 'node fixture-server.cjs' } }));
  fs.writeFileSync(path.join(root, 'web', 'task.cjs'), `console.log('${name} safe fixture');\n`);
  fs.writeFileSync(path.join(root, 'web', 'fixture-server.cjs'), [
    "const http = require('node:http');",
    "const args = process.argv.slice(2);",
    "const portIndex = args.indexOf('--port');",
    "const port = Number(args[portIndex + 1]);",
    "const server = http.createServer((_req, res) => res.end('fixture ready'));",
    "server.listen(port, '127.0.0.1');",
    "process.on('SIGTERM', () => server.close(() => process.exit(0)));"
  ].join('\n'));
  if (git) {
    const initialized = spawnSync('git', ['init', '-q'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' }
    });
    assert.equal(initialized.status, 0, initialized.stderr);
  }
  return { parent, root };
}

async function startTestServer() {
  const server = startServer(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function getProject(base) {
  const response = await fetch(`${base}/project`);
  return { status: response.status, body: await response.json() };
}

test('E0: A to B switch rebinds all workspace consumers and invalidates A authority without restart', async () => {
  const rootA = makeWorkspace('ProjectA', { git: true });
  const rootB = makeWorkspace('ExampleApp', { git: true });
  const plain = makeWorkspace('PlainFolder');
  const previousGitConfig = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  const initialContext = workspaceRoot.getWorkspaceContext();
  let serverHandle;

  try {
    const running = await startTestServer();
    serverHandle = running.server;

    const contextA = await actionGateway.activateWorkspace(rootA.root);
    assert.equal(contextA.name, 'ProjectA');
    assert.equal(contextA.root, fs.realpathSync(rootA.root));
    assert.equal(contextA.generation, initialContext.generation + 1);
    assert.equal(projectRegistry.getProject('drop').name, 'ProjectA');
    assert.equal(projectRegistry.getProject('drop').root, contextA.root);

    const projectA = await getProject(running.base);
    assert.equal(projectA.status, 200);
    assert.equal(projectA.body.project, 'ProjectA');
    assert.equal(projectA.body.root, contextA.root);
    assert.ok(projectA.body.files.some((file) => file.name === 'src' && file.type === 'folder'));

    const runtimeProposalA = await actionGateway.executeTool('runtime.start', { serviceId: 'web' });
    assert.equal(runtimeProposalA.success, true);
    assert.equal(runtimeProposalA.data.status, 'pending_approval');
    const runtimeStartedA = await actionGateway.executeTool('execution.approve', { approvalId: runtimeProposalA.data.approvalId });
    assert.equal(runtimeStartedA.success, true);
    assert.equal(runtimeStartedA.data.state, 'RUNNING');
    const runtimePort = runtimeStartedA.data.port;

    const handshake = vscodeBridge.beginHandshake('drop');
    vscodeBridge.acceptHandshake('drop', {
      nonce: handshake.nonce,
      clientInstanceId: 'tom-e0-project-a-client',
      vscodeVersion: 'test',
      workspaceFolders: [rootA.root],
      diagnostics: []
    });
    assert.equal(vscodeBridge.getConnection('drop').connected, true);

    const editApproval = editApprovalStore.createApproval('src/shared.ts', [], 'hash-a');
    const proposalForFailedSwitch = await actionGateway.executeTool('terminal.run', { command: 'npm run lint', cwd: 'web' });
    assert.equal(proposalForFailedSwitch.success, true);
    const failedGeneration = workspaceRoot.getWorkspaceContext();
    await assert.rejects(actionGateway.activateWorkspace(path.join(rootA.parent, 'does-not-exist')), /not accessible/);
    assert.strictEqual(workspaceRoot.getWorkspaceContext(), failedGeneration);
    assert.ok(editApprovalStore.getApproval(editApproval), 'failed switch preserves edit approval');
    const rejectedAfterFailure = await actionGateway.executeTool('execution.reject', { approvalId: proposalForFailedSwitch.data.approvalId });
    assert.equal(rejectedAfterFailure.success, true, 'failed switch preserves runtime approval');

    const taskResponse = await fetch(`${running.base}/task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'A task' })
    });
    assert.equal(taskResponse.status, 200);
    const taskAView = (await taskResponse.json()).task;
    const taskA = taskStore.get(taskAView.taskId);
    assert.equal(taskA.workspaceGeneration, contextA.generation);
    const proposalForSwitch = await actionGateway.executeTool('terminal.run', { command: 'npm run lint', cwd: 'web' });
    assert.equal(proposalForSwitch.success, true);
    const editApprovalForSwitch = editApprovalStore.createApproval('src/shared.ts', [], 'hash-a-2');

    const contextB = await actionGateway.activateWorkspace(rootB.root);
    assert.equal(contextB.name, 'ExampleApp');
    assert.equal(contextB.root, fs.realpathSync(rootB.root));
    assert.equal(contextB.generation, contextA.generation + 1);
    assert.equal(projectRegistry.getProject('drop').root, contextB.root);
    const oldRuntimePort = await actionGateway.executeTool('runtime.port', { serviceId: 'web' });
    assert.equal(oldRuntimePort.success, true);
    assert.equal(oldRuntimePort.data.occupied, false, 'activation terminates the TOM-owned A listener');
    const runtimeProposalB = await actionGateway.executeTool('runtime.start', { serviceId: 'web' });
    const runtimeStartedB = await actionGateway.executeTool('execution.approve', { approvalId: runtimeProposalB.data.approvalId });
    assert.equal(runtimeStartedB.success, true);
    assert.equal(runtimeStartedB.data.state, 'RUNNING');
    assert.equal(runtimeStartedB.data.port, runtimePort);
    const runtimePortB = await actionGateway.executeTool('runtime.port', { serviceId: 'web' });
    assert.equal(runtimePortB.success, true);
    assert.equal(runtimePortB.data.owned, true, 'rebound B gateway owns its managed listener');
    assert.equal(vscodeBridge.getConnection('drop').connected, false, 'VS Code A session is invalidated');
    assert.equal(editApprovalStore.getApproval(editApprovalForSwitch), null, 'edit approvals are invalidated');
    const staleRuntimeApproval = await actionGateway.executeTool('execution.approve', { approvalId: proposalForSwitch.data.approvalId });
    assert.equal(staleRuntimeApproval.success, false, 'runtime A approval cannot be executed on B');
    assert.match(staleRuntimeApproval.error, /Unknown or consumed approval/);
    const staleRequestTool = await workspaceRoot.runWithWorkspaceContext(
      () => actionGateway.executeTool('workspace.discover'), contextA
    );
    assert.equal(staleRequestTool.success, false);
    assert.match(staleRequestTool.error, /Workspace changed/);
    assert.equal(taskStore.isBoundToWorkspace(taskA.taskId, contextB.generation), false);

    const staleTaskView = await fetch(`${running.base}/task/${taskA.taskId}`);
    assert.equal(staleTaskView.status, 409);
    assert.match((await staleTaskView.json()).error, /previous workspace/);

    const staleChat = await fetch(`${running.base}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: taskA.taskId, message: 'inspect this project', history: [] })
    });
    assert.equal(staleChat.status, 409);
    assert.match((await staleChat.json()).error, /previous workspace/);

    const projectB = await getProject(running.base);
    assert.equal(projectB.body.project, 'ExampleApp');
    assert.equal(projectB.body.root, contextB.root);
    assert.ok(projectB.body.files.some((file) => file.name === 'src' && file.type === 'folder'));
    assert.equal(agent.readProjectFile('src/ExampleApp.txt').trim(), 'ExampleApp workspace evidence');
    assert.throws(() => agent.readProjectFile(path.join(rootA.root, 'src', 'ProjectA.txt')), /outside authorized workspace/);

    const gitStatus = await gitTool.status();
    assert.equal(typeof gitStatus, 'string');
    const discovery = await actionGateway.executeTool('workspace.discover');
    assert.equal(discovery.success, true);
    assert.equal(discovery.data.workspace.name, 'ExampleApp');
    assert.equal(discovery.data.workspace.root, contextB.root);
    assert.equal(discovery.data.repository.git, true);

    const terminalDiscovery = await actionGateway.executeTool('terminal.discover', { cwd: 'web' });
    assert.equal(terminalDiscovery.success, true);
    assert.equal(terminalDiscovery.data.cwd, fs.realpathSync(path.join(rootB.root, 'web')));
    const terminalTraversal = await actionGateway.executeTool('terminal.discover', { cwd: '../' });
    assert.equal(terminalTraversal.success, false, 'B terminal boundary still rejects traversal');

    const contextPlain = await actionGateway.activateWorkspace(plain.root);
    assert.equal(contextPlain.name, 'PlainFolder');
    const nonGitDiscovery = await actionGateway.executeTool('workspace.discover');
    assert.equal(nonGitDiscovery.success, true);
    assert.equal(nonGitDiscovery.data.workspace.root, fs.realpathSync(plain.root));
    assert.equal(nonGitDiscovery.data.repository.git, false);
    await assert.rejects(gitTool.status(), /Not a git repository/);

    const rootC = makeWorkspace('ConcurrentC');
    const rootD = makeWorkspace('ConcurrentD');
    try {
      const beforeConcurrent = workspaceRoot.getWorkspaceContext();
      const [contextC, contextD] = await Promise.all([
        actionGateway.activateWorkspace(rootC.root),
        actionGateway.activateWorkspace(rootD.root)
      ]);
      assert.equal(contextC.generation, beforeConcurrent.generation + 1);
      assert.equal(contextD.generation, beforeConcurrent.generation + 2);
      assert.equal(workspaceRoot.getWorkspaceContext().root, fs.realpathSync(rootD.root));
      assert.equal(projectRegistry.getProject('drop').name, 'ConcurrentD');
    } finally {
      fs.rmSync(rootC.parent, { recursive: true, force: true });
      fs.rmSync(rootD.parent, { recursive: true, force: true });
    }
  } finally {
    if (serverHandle) await new Promise((resolve) => serverHandle.close(resolve));
    if (workspaceRoot.getWorkspaceContext().root !== initialContext.root) {
      await actionGateway.activateWorkspace(initialContext.root);
    }
    await actionGateway.shutdown();
    if (previousRuntimePort === undefined) delete process.env.TOM_RUNTIME_WEB_PORT;
    else process.env.TOM_RUNTIME_WEB_PORT = previousRuntimePort;
    if (previousGitConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previousGitConfig;
    for (const fixture of [rootA, rootB, plain]) fs.rmSync(fixture.parent, { recursive: true, force: true });
  }
});
