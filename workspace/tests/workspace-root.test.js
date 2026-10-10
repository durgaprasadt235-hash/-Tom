const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const workspaceRootModule = require('../tools/workspace-root');

function resetWorkspaceCache() {
  workspaceRootModule._resetWorkspaceRootForTests();
  delete require.cache[require.resolve('../agent')];
  delete require.cache[require.resolve('../tools/git-tool')];
  delete require.cache[require.resolve('../plugins/runtime/project-registry')];
  delete require.cache[require.resolve('../tools/context-builder')];
}

function makeWorkspaceFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-workspace-'));
  fs.mkdirSync(path.join(root, 'web'), { recursive: true });
  fs.writeFileSync(path.join(root, 'hello.txt'), 'hello workspace\n');
  fs.writeFileSync(
    path.join(root, 'web/package.json'),
    JSON.stringify({ scripts: { test: 'node task.cjs' } })
  );
  return root;
}

test('TOM starts with a valid configured workspace', () => {
  const root = makeWorkspaceFixture();
  try {
    const resolved = workspaceRootModule.resolveWorkspaceRoot({ env: { TOM_WORKSPACE_ROOT: root } });
    assert.equal(resolved.root, fs.realpathSync(root));
    assert.equal(resolved.source, 'TOM_WORKSPACE_ROOT');
    assert.equal(resolved.configured, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('invalid and nonexistent workspace roots are rejected clearly', () => {
  assert.throws(
    () => workspaceRootModule.resolveWorkspaceRoot({ env: { TOM_WORKSPACE_ROOT: '/tmp/tom-missing-workspace-xyz' } }),
    /not accessible/
  );
  const file = path.join(os.tmpdir(), `tom-workspace-file-${process.pid}.txt`);
  fs.writeFileSync(file, 'x');
  try {
    assert.throws(
      () => workspaceRootModule.resolveWorkspaceRoot({ env: { TOM_WORKSPACE_ROOT: file } }),
      /not a directory/
    );
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('selected symlink workspace roots resolve to one canonical root', () => {
  const fixture = makeWorkspaceFixture();
  const link = fixture + '-alias';
  try {
    fs.symlinkSync(fixture, link, 'dir');
    const context = workspaceRootModule.validateWorkspaceRoot(link);
    assert.equal(context.root, fs.realpathSync(fixture));
    assert.notEqual(context.root, path.resolve(link));
  } finally {
    fs.rmSync(link, { force: true });
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('configured workspace root is contained for reads, traversal, absolute, symlink, and cwd', () => {
  const root = makeWorkspaceFixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-outside-'));
  const secretPath = path.join(outside, 'secret.txt');
  fs.writeFileSync(secretPath, 'secret');
  const linkPath = path.join(root, 'evil-link.txt');
  let linkCreated = false;
  try {
    fs.symlinkSync(secretPath, linkPath);
    linkCreated = true;
  } catch (_) {
    linkCreated = false;
  }
  const previous = process.env.TOM_WORKSPACE_ROOT;
  process.env.TOM_WORKSPACE_ROOT = root;
  resetWorkspaceCache();
  try {
    const agent = require('../agent');
    const policy = require('../tools/command-policy');
    assert.equal(agent.readProjectFile('hello.txt').trim(), 'hello workspace');
    assert.throws(() => agent.readProjectFile('../outside.txt'), /blocked/i);
    assert.throws(() => agent.readProjectFile('/etc/passwd'), /blocked/i);
    if (linkCreated) {
      assert.throws(() => agent.readProjectFile('evil-link.txt'), /blocked/i);
    }
    assert.throws(() => policy.resolveCwd(agent.getWorkspaceRoot(), '../'), /traversal|outside/i);
    assert.throws(() => policy.resolveCwd(agent.getWorkspaceRoot(), '/tmp'), /project-relative|outside/i);
    const cwd = policy.resolveCwd(agent.getWorkspaceRoot(), 'web');
    assert.equal(cwd, fs.realpathSync(path.join(root, 'web')));
  } finally {
    if (previous === undefined) delete process.env.TOM_WORKSPACE_ROOT;
    else process.env.TOM_WORKSPACE_ROOT = previous;
    resetWorkspaceCache();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('git operates against the configured root', async () => {
  const root = makeWorkspaceFixture();
  const init = spawnSync('git', ['init'], { cwd: root });
  assert.equal(init.status, 0);
  const previous = process.env.TOM_WORKSPACE_ROOT;
  process.env.TOM_WORKSPACE_ROOT = root;
  resetWorkspaceCache();
  try {
    const git = require('../tools/git-tool');
    const status = await git.status();
    assert.equal(typeof status, 'string');
  } finally {
    if (previous === undefined) delete process.env.TOM_WORKSPACE_ROOT;
    else process.env.TOM_WORKSPACE_ROOT = previous;
    resetWorkspaceCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('VS Code authorization uses the configured root', () => {
  const root = makeWorkspaceFixture();
  const previous = process.env.TOM_WORKSPACE_ROOT;
  process.env.TOM_WORKSPACE_ROOT = root;
  resetWorkspaceCache();
  try {
    const bridge = require('../plugins/vscode/vscode-bridge');
    const bad = bridge.beginHandshake('drop');
    assert.throws(
      () => bridge.acceptHandshake('drop', {
        nonce: bad.nonce,
        clientInstanceId: 'tom-test-workspace-discovery-01',
        vscodeVersion: 'test',
        workspaceFolders: ['/tmp/tom-unrelated-folder-xyz'],
        diagnostics: []
      }),
      /authorized_workspace_not_open/
    );
    const good = bridge.beginHandshake('drop');
    const connection = bridge.acceptHandshake('drop', {
      nonce: good.nonce,
      clientInstanceId: 'tom-test-workspace-discovery-02',
      vscodeVersion: 'test',
      workspaceFolders: [root],
      diagnostics: []
    });
    assert.ok(connection.sessionId);
    bridge.disconnect('drop', connection.sessionId, 'tom-test-workspace-discovery-02');
  } finally {
    if (previous === undefined) delete process.env.TOM_WORKSPACE_ROOT;
    else process.env.TOM_WORKSPACE_ROOT = previous;
    resetWorkspaceCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workspace identity reports the configured root name', () => {
  const root = makeWorkspaceFixture();
  const previous = process.env.TOM_WORKSPACE_ROOT;
  process.env.TOM_WORKSPACE_ROOT = root;
  resetWorkspaceCache();
  try {
    const agent = require('../agent');
    assert.equal(agent.getWorkspaceRoot(), fs.realpathSync(root));
    assert.equal(agent.getWorkspaceName(), path.basename(fs.realpathSync(root)));
  } finally {
    if (previous === undefined) delete process.env.TOM_WORKSPACE_ROOT;
    else process.env.TOM_WORKSPACE_ROOT = previous;
    resetWorkspaceCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workspace context is canonical and cannot activate without its lifecycle coordinator', async () => {
  const rootA = makeWorkspaceFixture();
  const rootB = makeWorkspaceFixture();
  const previous = process.env.TOM_WORKSPACE_ROOT;
  process.env.TOM_WORKSPACE_ROOT = rootA;
  resetWorkspaceCache();
  try {
    const initial = workspaceRootModule.getWorkspaceContext();
    assert.equal(initial.root, fs.realpathSync(rootA));
    assert.equal(initial.canonicalRoot, initial.root);
    assert.equal(initial.name, path.basename(initial.root));
    assert.equal(initial.generation, 1);
    assert.ok(Object.isFrozen(initial));

    await assert.rejects(workspaceRootModule.activateWorkspace(rootB), /lifecycle is unavailable/);
    assert.strictEqual(workspaceRootModule.getWorkspaceContext(), initial);
  } finally {
    if (previous === undefined) delete process.env.TOM_WORKSPACE_ROOT;
    else process.env.TOM_WORKSPACE_ROOT = previous;
    resetWorkspaceCache();
    for (const root of [rootA, rootB]) fs.rmSync(root, { recursive: true, force: true });
  }
});

test('failed validation preserves context and operation snapshots never retarget', async () => {
  const rootA = makeWorkspaceFixture();
  const rootB = makeWorkspaceFixture();
  const previous = process.env.TOM_WORKSPACE_ROOT;
  process.env.TOM_WORKSPACE_ROOT = rootA;
  resetWorkspaceCache();
  try {
    const activeA = workspaceRootModule.getWorkspaceContext();
    const fileCandidate = path.join(rootA, 'hello.txt');
    await assert.rejects(workspaceRootModule.activateWorkspace(fileCandidate, async () => {}), /not a directory/);
    await assert.rejects(workspaceRootModule.activateWorkspace(path.join(rootA, 'missing'), async () => {}), /not accessible/);
    assert.strictEqual(workspaceRootModule.getWorkspaceContext(), activeA);

    const requestRoot = await workspaceRootModule.runWithWorkspaceContext(
      () => workspaceRootModule.getWorkspaceRoot(), activeA
    );
    assert.equal(requestRoot, fs.realpathSync(rootA));
    assert.strictEqual(workspaceRootModule.getWorkspaceContext(), activeA);
    await assert.rejects(workspaceRootModule.activateWorkspace(rootB), /lifecycle is unavailable/);
    assert.strictEqual(workspaceRootModule.getWorkspaceContext(), activeA);
  } finally {
    if (previous === undefined) delete process.env.TOM_WORKSPACE_ROOT;
    else process.env.TOM_WORKSPACE_ROOT = previous;
    resetWorkspaceCache();
    fs.rmSync(rootA, { recursive: true, force: true });
    fs.rmSync(rootB, { recursive: true, force: true });
  }
});

