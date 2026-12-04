// E1.3 STEP 5 — POST /projects/:id/activate focused API tests.
// Isolated TOM_PROJECTS_FILE; E0 restored after each mutating test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const probe = spawnSync(process.execPath, ['-e', [
  "const net = require('node:net');",
  "const s = net.createServer();",
  "s.listen(0, '127.0.0.1', () => { process.stdout.write(String(s.address().port)); s.close(); });"
].join('\n')], { encoding: 'utf8' });
if (probe.status !== 0) throw new Error('port probe failed');
process.env.TOM_RUNTIME_WEB_PORT = probe.stdout.trim();

const serverModule = require('../server');
const { startServer, setProjectActivateForTests, isLoopbackHost } = serverModule;
const workspaceRoot = require('../tools/workspace-root');
const actionGateway = require('../tools/action-gateway');
const projectRegistryStore = require('../tools/project-registry-store');

function isolatedRegistry(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-activate-'));
  const file = path.join(dir, 'projects.json');
  const prev = process.env.TOM_PROJECTS_FILE;
  process.env.TOM_PROJECTS_FILE = file;
  t.after(() => {
    if (prev === undefined) delete process.env.TOM_PROJECTS_FILE;
    else process.env.TOM_PROJECTS_FILE = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return file;
}

function makeDir(name) {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-activate-proj-')), name);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'note.txt'), 'x');
  return root;
}

async function startTestServer() {
  const server = startServer(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function postActivate(base, id, opts = {}) {
  const res = await fetch(`${base}/projects/${encodeURIComponent(id)}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
  let parsed = null;
  try { parsed = await res.json(); } catch (_) { parsed = null; }
  return { status: res.status, body: parsed };
}

test('successful A -> B activation: E0 root + generation updated, activeId persisted', async (t) => {
  isolatedRegistry(t);
  const initial = workspaceRoot.getWorkspaceContext();
  const dirA = makeDir('AlphaProj');
  const dirB = makeDir('BetaProj');
  t.after(() => {
    for (const d of [dirA, dirB]) fs.rmSync(path.dirname(d), { recursive: true, force: true });
  });
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initial.root) {
      await actionGateway.activateWorkspace(initial.root);
    }
  });
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const a = await projectRegistryStore.addProject(dirA);
  const b = await projectRegistryStore.addProject(dirB);
  const gen0 = workspaceRoot.getWorkspaceContext().generation;

  const resA = await postActivate(running.base, a.id);
  assert.equal(resA.status, 200);
  assert.deepEqual(Object.keys(resA.body).sort(), ['generation', 'ok', 'project']);
  assert.deepEqual(Object.keys(resA.body.project).sort(), ['id', 'name', 'root']);
  assert.equal(resA.body.ok, true);
  assert.equal(resA.body.project.id, a.id);
  assert.equal(resA.body.project.root, fs.realpathSync(dirA));
  assert.equal(resA.body.generation, gen0 + 1);
  assert.equal(workspaceRoot.getWorkspaceContext().root, fs.realpathSync(dirA));

  const resB = await postActivate(running.base, b.id);
  assert.equal(resB.status, 200);
  assert.equal(resB.body.ok, true);
  assert.equal(resB.body.project.id, b.id);
  assert.equal(resB.body.project.root, fs.realpathSync(dirB));
  assert.equal(resB.body.generation, gen0 + 2);
  assert.equal(workspaceRoot.getWorkspaceContext().root, fs.realpathSync(dirB));
  assert.equal(workspaceRoot.getWorkspaceContext().generation, gen0 + 2);
  assert.equal(projectRegistryStore.getActiveProjectId(), b.id);
});

test('repeated activation is idempotent (no generation bump)', async (t) => {
  isolatedRegistry(t);
  const initial = workspaceRoot.getWorkspaceContext();
  const dir = makeDir('IdemProj');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initial.root) {
      await actionGateway.activateWorkspace(initial.root);
    }
  });
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const entry = await projectRegistryStore.addProject(dir);
  const first = await postActivate(running.base, entry.id);
  assert.equal(first.status, 200);
  const gen = workspaceRoot.getWorkspaceContext().generation;
  const second = await postActivate(running.base, entry.id);
  assert.equal(second.status, 200);
  assert.equal(second.body.ok, true);
  assert.equal(second.body.generation, gen);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, gen);
  assert.equal(projectRegistryStore.getActiveProjectId(), entry.id);
});

test('unknown/invalid IDs -> 404, E0 unchanged', async (t) => {
  isolatedRegistry(t);
  const before = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const unknown = '11111111-2222-4333-8444-555555555555';
  for (const badId of [unknown, 'not-a-uuid', 'drop']) {
    const res = await postActivate(running.base, badId);
    assert.equal(res.status, 404, `expected 404 for ${badId}`);
    assert.deepEqual(res.body, { ok: false, error: 'Unknown project' });
  }
  assert.equal(workspaceRoot.getWorkspaceContext().root, before.root);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
});

test('missing/moved root -> 410, previous workspace preserved', async (t) => {
  isolatedRegistry(t);
  const initial = workspaceRoot.getWorkspaceContext();
  const dir = makeDir('GoneProj');
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initial.root) {
      await actionGateway.activateWorkspace(initial.root);
    }
  });
  const entry = await projectRegistryStore.addProject(dir);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  const before = workspaceRoot.getWorkspaceContext();
  const res = await postActivate(running.base, entry.id);
  assert.equal(res.status, 410);
  assert.deepEqual(res.body, { ok: false, error: 'Project folder is no longer available' });
  assert.equal(workspaceRoot.getWorkspaceContext().root, before.root);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);

test('browser-supplied path/root rejected with 400', async (t) => {
  isolatedRegistry(t);
  const before = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const someId = '11111111-2222-4333-8444-555555555555';
  const withPath = await postActivate(running.base, someId, { body: { path: '/tmp/evil' } });
  assert.equal(withPath.status, 400);
  const withRoot = await postActivate(running.base, someId, { body: { root: '/tmp/evil' } });
  assert.equal(withRoot.status, 400);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
});

test('cross-origin rejected with 403', async (t) => {
  isolatedRegistry(t);
  const before = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const someId = '11111111-2222-4333-8444-555555555555';
  const xorig = await postActivate(running.base, someId, { headers: { Origin: 'https://evil.example.com' } });
  assert.equal(xorig.status, 403);
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost('evil.example.com'), false);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
});

test('concurrent activation rejected with 409', async (t) => {
  isolatedRegistry(t);
  const dir = makeDir('BusyProj');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const entry = await projectRegistryStore.addProject(dir);
  setProjectActivateForTests(true);
  t.after(() => setProjectActivateForTests(false));
  const busy = await postActivate(running.base, entry.id);
  assert.equal(busy.status, 409);
  assert.equal(busy.body.ok, false);
});

test('failed transition preserves previous workspace (422)', async (t) => {
  isolatedRegistry(t);
  const initial = workspaceRoot.getWorkspaceContext();
  const dir = makeDir('FailProj');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initial.root) {
      await actionGateway.activateWorkspace(initial.root);
    }
  });
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const entry = await projectRegistryStore.addProject(dir);
  const before = workspaceRoot.getWorkspaceContext();
  const original = actionGateway.activateWorkspace;
  actionGateway.activateWorkspace = async () => { throw new Error('simulated transition failure'); };
  t.after(() => { actionGateway.activateWorkspace = original; });
  const res = await postActivate(running.base, entry.id);
  assert.equal(res.status, 422);
  assert.deepEqual(res.body, { ok: false, error: 'Project activation failed' });
  assert.equal(workspaceRoot.getWorkspaceContext().root, before.root);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
  assert.equal(projectRegistryStore.getActiveProjectId(), null);
});

test('registry persistence failure after E0 switch -> explicit partial 500', async (t) => {
  isolatedRegistry(t);
  const initial = workspaceRoot.getWorkspaceContext();
  const dirA = makeDir('PartialA');
  const dirB = makeDir('PartialB');
  t.after(() => {
    for (const d of [dirA, dirB]) fs.rmSync(path.dirname(d), { recursive: true, force: true });
  });
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initial.root) {
      await actionGateway.activateWorkspace(initial.root);
    }
  });
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const a = await projectRegistryStore.addProject(dirA);
  const b = await projectRegistryStore.addProject(dirB);
  const okA = await postActivate(running.base, a.id);
  assert.equal(okA.status, 200);
  const originalSetActive = projectRegistryStore.setActiveProject;
  projectRegistryStore.setActiveProject = async () => { throw new Error('simulated disk failure'); };
  t.after(() => { projectRegistryStore.setActiveProject = originalSetActive; });
  const res = await postActivate(running.base, b.id);
  assert.equal(res.status, 500);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.partial, true);
  assert.equal(res.body.project.id, b.id);
  assert.ok(typeof res.body.generation === 'number');
  assert.equal(workspaceRoot.getWorkspaceContext().root, fs.realpathSync(dirB));
  assert.equal(res.body.generation, workspaceRoot.getWorkspaceContext().generation);
  projectRegistryStore.setActiveProject = originalSetActive;
  assert.equal(projectRegistryStore.getActiveProjectId(), a.id);
});

test('corrupt registry -> sanitized 500, E0 unchanged', async (t) => {
  const file = isolatedRegistry(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{broken', { mode: 0o600 });
  const before = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const res = await postActivate(running.base, '11111111-2222-4333-8444-555555555555');
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { ok: false, error: 'Project registry is unavailable' });
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
});

});
