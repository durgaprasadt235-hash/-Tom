// E1.3 STEP 4 — GET /projects focused tests. Isolated TOM_PROJECTS_FILE.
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

const { startServer } = require('../server');
const workspaceRoot = require('../tools/workspace-root');
const actionGateway = require('../tools/action-gateway');

function isolatedRegistry(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-list-'));
  const file = path.join(dir, 'projects.json');
  const prev = process.env.TOM_PROJECTS_FILE;
  process.env.TOM_PROJECTS_FILE = file;
  t.after(() => {
    if (prev === undefined) delete process.env.TOM_PROJECTS_FILE;
    else process.env.TOM_PROJECTS_FILE = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const k of Object.keys(require.cache)) {
    if (k.endsWith('project-registry-store.js')) delete require.cache[k];
  }
  return require('../tools/project-registry-store');
}

function makeDir(name) {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-list-proj-')), name);
  fs.mkdirSync(root, { recursive: true });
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

async function getProjects(base, headers = {}) {
  const res = await fetch(`${base}/projects`, { headers });
  let body = null;
  try { body = await res.json(); } catch (_) { body = null; }
  return { status: res.status, body };
}

test('empty registry returns null active + empty list, no generation change', async (t) => {
  isolatedRegistry(t);
  const before = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const res = await getProjects(running.base);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { activeId: null, projects: [] });
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
});

test('multiple projects: stable order + E0 active detected, stale activeId ignored', async (t) => {
  const store = isolatedRegistry(t);
  const initial = workspaceRoot.getWorkspaceContext();
  const dirA = makeDir('Zebra');
  const dirB = makeDir('Mango');
  t.after(() => { for (const d of [dirA, dirB]) fs.rmSync(path.dirname(d), { recursive: true, force: true }); });
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initial.root) {
      await actionGateway.activateWorkspace(initial.root);
    }
    await actionGateway.shutdown();
  });
  const a = await store.addProject(dirA);
  const b = await store.addProject(dirB);
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  let res = await getProjects(running.base);
  assert.equal(res.status, 200);
  assert.equal(res.body.activeId, null);
  assert.ok(res.body.projects.every((p) => p.active === false));
  // Name order when neither opened (no lastOpenedAt): Mango before Zebra.
  assert.deepEqual(res.body.projects.map((p) => p.name), ['Mango', 'Zebra']);
  // Poison registry.activeId: E0 is elsewhere, endpoint must still ignore it.
  await store.setActiveProject(a.id);
  res = await getProjects(running.base);
  assert.equal(res.body.activeId, null);
  assert.ok(res.body.projects.every((p) => p.active === false));
  await actionGateway.activateWorkspace(dirB);
  await store.setActiveProject(a.id); // re-poison: still must report B
  res = await getProjects(running.base);
  assert.equal(res.body.activeId, b.id);
  // Order is lastOpenedAt-first (A was touched last), active is E0-derived:
  // the two signals are independent by design.
  assert.equal(res.body.projects.find((p) => p.id === b.id).active, true);
  assert.equal(res.body.projects.find((p) => p.id === a.id).active, false);
  assert.equal(res.body.projects[0].id, a.id);
  await store.setActiveProject(b.id);
  res = await getProjects(running.base);
  assert.equal(res.body.projects[0].id, b.id);
  for (const p of res.body.projects) {
    assert.deepEqual(Object.keys(p).sort(), ['active', 'id', 'name', 'root']);
  }
  const gen = workspaceRoot.getWorkspaceContext().generation;
  await getProjects(running.base);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, gen);
});

test('active E0 root not registered -> null active, all inactive', async (t) => {
  const store = isolatedRegistry(t);
  const initial = workspaceRoot.getWorkspaceContext();
  const dir = makeDir('Registered');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initial.root) {
      await actionGateway.activateWorkspace(initial.root);
    }
    await actionGateway.shutdown();
  });
  await store.addProject(dir);
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const res = await getProjects(running.base);
  assert.equal(res.status, 200);
  assert.equal(res.body.activeId, null);
  assert.equal(res.body.projects.length, 1);
  assert.equal(res.body.projects[0].active, false);
});

test('corrupt registry -> sanitized 500; cross-origin -> 403', async (t) => {
  isolatedRegistry(t);
  const file = process.env.TOM_PROJECTS_FILE;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{broken', { mode: 0o600 });
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  const bad = await getProjects(running.base);
  assert.equal(bad.status, 500);
  assert.deepEqual(bad.body, { ok: false, error: 'Project registry is unavailable' });
  const xorig = await getProjects(running.base, { Origin: 'https://evil.example.com' });
  assert.equal(xorig.status, 403);
});

