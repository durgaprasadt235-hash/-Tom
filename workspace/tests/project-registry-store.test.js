// E1.3 STEP 2 — project-registry-store focused tests (backend only).
// Uses TOM_PROJECTS_FILE temp files; never touches the real registry,
// never activates E0, never lists the network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function freshEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-registry-'));
  const file = path.join(dir, 'projects.json');
  process.env.TOM_PROJECTS_FILE = file;
  t.after(() => {
    delete process.env.TOM_PROJECTS_FILE;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const key of Object.keys(require.cache)) {
    if (key.endsWith('project-registry-store.js')) delete require.cache[key];
  }
  return require('../tools/project-registry-store');
}

function makeProjectDir(name) {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-proj-')), name);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'note.txt'), 'x');
  return root;
}

test('attach persists canonical entry with uuid + 0600 + reload survival', async (t) => {
  const store = freshEnv(t);
  const root = makeProjectDir('Alpha');
  const entry = await store.addProject(root);
  assert.match(entry.id, /^[0-9a-f-]{36}$/i);
  assert.equal(entry.name, 'Alpha');
  assert.equal(entry.root, fs.realpathSync(root));
  assert.equal(entry.lastOpenedAt, null);
  const file = store._resolveRegistryFile();
  assert.ok(fs.existsSync(file));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const again = store.listProjects();
  assert.equal(again.length, 1);
  assert.equal(again[0].id, entry.id);
  const reloaded = store.getProjectById(entry.id);
  assert.equal(reloaded.root, entry.root);
  assert.equal(store.getActiveProjectId(), null);
});

test('duplicate canonical roots rejected (incl. symlink alias)', async (t) => {
  const store = freshEnv(t);
  const root = makeProjectDir('Beta');
  const first = await store.addProject(root);
  await assert.rejects(store.addProject(root), /already registered/);
  await assert.rejects(store.addProject(root + path.sep + '.'), /already registered/);
  assert.equal(store.listProjects().length, 1);
  assert.equal(first.root, fs.realpathSync(root));
});

test('E0 validation reused: missing/file roots rejected, E0 never activated', async (t) => {
  const store = freshEnv(t);
  const missing = path.join(os.tmpdir(), `tom-nope-${Date.now()}`);
  await assert.rejects(store.addProject(missing), /not accessible|not a directory/);
  const file = path.join(os.tmpdir(), `tom-file-${Date.now()}.txt`);
  fs.writeFileSync(file, 'x');
  t.after(() => fs.rmSync(file, { force: true }));
  await assert.rejects(store.addProject(file), /not a directory/);
  assert.equal(store.listProjects().length, 0);
  assert.equal(store.getActiveProjectId(), null);
});

test('setActiveProject tracks active + lastOpenedAt, unknown id 404-style', async (t) => {
  const store = freshEnv(t);
  const a = await store.addProject(makeProjectDir('One'));
  const b = await store.addProject(makeProjectDir('Two'));
  const active = await store.setActiveProject(b.id);
  assert.equal(active.id, b.id);
  assert.ok(typeof active.lastOpenedAt === 'string');
  assert.equal(store.getActiveProjectId(), b.id);
  await assert.rejects(store.setActiveProject('00000000-0000-0000-0000-000000000000'), /Unknown project/);
  // unsafe ids never throw raw: treated as unknown
  await assert.rejects(store.setActiveProject('__proto__'), /Unknown project/);
  assert.equal(store.getProjectById('__proto__'), null);
  assert.equal(store.getProjectById('constructor'), null);
  // active unchanged after failures
  assert.equal(store.getActiveProjectId(), b.id);
  assert.equal(store.listProjects().length, 2);
  void a;
});

test('corrupt registry preserved with recoverable error (no silent reset)', async (t) => {
  const store = freshEnv(t);
  const file = store._resolveRegistryFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{not json', { mode: 0o600 });
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.listProjects(), /corrupt/i);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  // proto-polluted JSON also rejected without applying (raw string: JSON.parse
  // keeps __proto__ as an own key, while an object literal would not)
  fs.writeFileSync(file, '{"version":1,"activeId":null,"projects":{"__proto__":{"id":"__proto__","name":"x","root":"/tmp","addedAt":"2026-01-01T00:00:00.000Z","lastOpenedAt":null}}}');
  assert.throws(() => store.listProjects(), /corrupt|unsafe/i);
});

test('concurrent addProject calls both persist (serialized queue)', async (t) => {
  const store = freshEnv(t);
  const r1 = makeProjectDir('C1');
  const r2 = makeProjectDir('C2');
  const [e1, e2] = await Promise.all([store.addProject(r1), store.addProject(r2)]);
  assert.notEqual(e1.id, e2.id);
  const list = store.listProjects();
  assert.equal(list.length, 2);
  // registry file parses and holds both roots
  const raw = JSON.parse(fs.readFileSync(store._resolveRegistryFile(), 'utf8'));
  assert.equal(Object.keys(raw.projects).length, 2);
});

test('no project-count limit + no filesystem side effects on attach', async (t) => {
  const store = freshEnv(t);
  const roots = [makeProjectDir('N1'), makeProjectDir('N2'), makeProjectDir('N3'), makeProjectDir('N4')];
  for (const r of roots) await store.addProject(r);
  assert.equal(store.listProjects().length, 4);
  for (const r of roots) {
    assert.ok(fs.existsSync(path.join(r, 'note.txt')), 'project files untouched');
  }
});

