// E1.3 STEP 3 — POST /projects/attach focused API tests.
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
const { startServer, setProjectAttachForTests } = serverModule;
const workspaceRoot = require('../tools/workspace-root');
const workspacePicker = require('../tools/workspace-picker');

function isolatedRegistry(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-attach-'));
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
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-attach-proj-')), name);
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

async function postAttach(base, opts = {}) {
  const res = await fetch(`${base}/projects/attach`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
  let parsed = null;
  try { parsed = await res.json(); } catch (_) { parsed = null; }
  return { status: res.status, body: parsed };
}

test('attach succeeds, E0 unchanged, entry persisted with id', async (t) => {
  isolatedRegistry(t);
  const before = workspaceRoot.getWorkspaceContext();
  const dir = makeDir('AttachedOne');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  t.after(() => workspacePicker.clearPickerOverride());
  workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: dir }));
  const res = await postAttach(running.base);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.cancelled, false);
  assert.match(res.body.project.id, /^[0-9a-f-]{36}$/i);
  assert.equal(res.body.project.name, 'AttachedOne');
  assert.equal(res.body.project.root, fs.realpathSync(dir));
  const after = workspaceRoot.getWorkspaceContext();
  assert.equal(after.root, before.root);
  assert.equal(after.generation, before.generation);
  const store = require('../tools/project-registry-store');
  assert.equal(store.listProjects().length, 1);
  assert.equal(store.getActiveProjectId(), null);
});

test('cancel returns ok/cancelled with no state change', async (t) => {
  isolatedRegistry(t);
  const before = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  t.after(() => workspacePicker.clearPickerOverride());
  workspacePicker.setPickerOverride(async () => ({ cancelled: true }));
  const res = await postAttach(running.base);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, cancelled: true });
  const store = require('../tools/project-registry-store');
  assert.equal(store.listProjects().length, 0);
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
});

test('duplicate root 409; invalid folder 422 without fs details', async (t) => {
  isolatedRegistry(t);
  const dir = makeDir('DupProj');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  t.after(() => workspacePicker.clearPickerOverride());
  workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: dir }));
  const first = await postAttach(running.base);
  assert.equal(first.status, 200);
  const dup = await postAttach(running.base);
  assert.equal(dup.status, 409);
  assert.equal(dup.body.ok, false);
  const missing = path.join(os.tmpdir(), `tom-missing-${Date.now()}`);
  workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: missing }));
  const bad = await postAttach(running.base);
  assert.equal(bad.status, 422);
  assert.equal(bad.body.ok, false);
  assert.equal(bad.body.error, 'Selected folder is not a valid project');
});

test('path injection 400; cross-origin 403; single-flight 409', async (t) => {
  isolatedRegistry(t);
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  t.after(() => workspacePicker.clearPickerOverride());
  workspacePicker.setPickerOverride(async () => { throw new Error('picker must not run'); });
  const withPath = await postAttach(running.base, { body: { path: '/tmp/evil' } });
  assert.equal(withPath.status, 400);
  const withRoot = await postAttach(running.base, { body: { root: '/tmp/evil' } });
  assert.equal(withRoot.status, 400);
  const xorig = await postAttach(running.base, { headers: { Origin: 'https://evil.example.com' } });
  assert.equal(xorig.status, 403);
  setProjectAttachForTests(true);
  t.after(() => setProjectAttachForTests(false));
  workspacePicker.setPickerOverride(async () => ({ cancelled: true }));
  const busy = await postAttach(running.base);
  assert.equal(busy.status, 409);
});

test('corrupt registry returns sanitized 500, E0 unchanged', async (t) => {
  const file = isolatedRegistry(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{broken', { mode: 0o600 });
  const dir = makeDir('CorruptTarget');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const running = await startTestServer();
  t.after(() => new Promise((r) => running.server.close(r)));
  t.after(() => workspacePicker.clearPickerOverride());
  workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: dir }));
  const before = workspaceRoot.getWorkspaceContext();
  const res = await postAttach(running.base);
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { ok: false, error: 'Project registry is unavailable' });
  assert.equal(workspaceRoot.getWorkspaceContext().generation, before.generation);
});

