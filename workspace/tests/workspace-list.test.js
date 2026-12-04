// E1.2 STEP 5 — workspace.list (governed lazy directory listing).
//
// Focused tests for agent.listProjectDirectory and its Action Gateway
// registration: list the IMMEDIATE children of any directory inside the
// active E0 workspace, through the same validateProjectPath +
// getProjectTree primitives that back /project, workspace.discover and
// /file. UI and TOM Chat share this one capability via POST /tools/execute.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const actionGateway = require('../tools/action-gateway');
const workspaceRoot = require('../tools/workspace-root');

function makeFixture() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-e1-list-'));
  const root = fs.realpathSync(parent);
  // Root-level files
  fs.writeFileSync(path.join(root, 'readme.md'), '# fixture\n');
  fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules\n');
  // One level down
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'index.js'), 'export {}\n');
  fs.mkdirSync(path.join(root, 'src', 'app'));
  fs.writeFileSync(path.join(root, 'src', 'app', 'App.js'), 'export default {}\n');
  fs.mkdirSync(path.join(root, 'src', 'components'));
  fs.writeFileSync(path.join(root, 'src', 'components', 'Button.tsx'), 'export {}\n');
  // Two levels down: a grandchild a depth-1 listing must never return.
  fs.mkdirSync(path.join(root, 'src', 'components', 'ui'));
  fs.writeFileSync(path.join(root, 'src', 'components', 'ui', 'Button.tsx'), 'export {}\n');
  // Excluded entries inside a listable directory.
  fs.writeFileSync(path.join(root, 'src', '.env.local'), 'SECRET=1\n');
  fs.writeFileSync(path.join(root, 'src', 'key.pem'), 'not-really-a-key\n');
  fs.mkdirSync(path.join(root, 'src', 'node_modules'));
  fs.writeFileSync(path.join(root, 'src', 'node_modules', 'lodash.js'), '// blocked\n');
  return { parent, root };
}

async function listViaGateway(toolArgs) {
  return actionGateway.executeTool('workspace.list', toolArgs);
}

function activateFixture(t) {
  const initialContext = workspaceRoot.getWorkspaceContext();
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initialContext.root) {
      await actionGateway.activateWorkspace(initialContext.root);
    }
  });
  return initialContext;
}

test('workspace.list is registered as a read tool requiring args', () => {
  const tool = actionGateway.getRegisteredTools().find((t) => t.name === 'workspace.list');
  assert.ok(tool, 'workspace.list appears in the registry');
  assert.equal(tool.riskLevel, 'read');
  assert.equal(tool.capability, 'workspace.list');
});

test('workspace.list path "" lists immediate children of the workspace root', async (t) => {
  const fixture = makeFixture();
  activateFixture(t);
  try {
    await actionGateway.activateWorkspace(fixture.root);

    const listed = await listViaGateway({ path: '' });
    assert.equal(listed.success, true);

    // Stable shape: { path, entries, truncated }.
    assert.deepEqual(Object.keys(listed.data).sort(), ['entries', 'path', 'truncated']);
    assert.equal(listed.data.path, '');
    assert.equal(typeof listed.data.truncated, 'boolean');
    assert.equal(listed.data.truncated, false);

    const names = listed.data.entries.map((entry) => entry.name).sort();
    assert.deepEqual(names, ['.gitignore', 'readme.md', 'src']);
    for (const entry of listed.data.entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['name', 'type']);
      assert.ok(!entry.name.includes(path.sep), 'entries are immediate children only');
      assert.ok(entry.type === 'file' || entry.type === 'folder');
    }
    const byName = Object.fromEntries(listed.data.entries.map((entry) => [entry.name, entry]));
    assert.equal(byName['src'].type, 'folder');
    assert.equal(byName['readme.md'].type, 'file');
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
  }
});

test('workspace.list "src" lists only src immediate children — no grandchildren', async (t) => {
  const fixture = makeFixture();
  activateFixture(t);
  try {
    await actionGateway.activateWorkspace(fixture.root);

    const listed = await listViaGateway({ path: 'src' });
    assert.equal(listed.success, true);
    assert.equal(listed.data.path, 'src');
    assert.equal(listed.data.truncated, false);

    const names = listed.data.entries.map((entry) => entry.name).sort();
    // The critical lazy-expand contract: the crawler walks from the workspace
    // root, so children arrive as "src/app", "src/components"… and must be
    // reported relative to the REQUESTED directory ("app", "components").
    assert.deepEqual(names, ['app', 'components', 'index.js']);
    const byName = Object.fromEntries(listed.data.entries.map((entry) => [entry.name, entry]));
    assert.equal(byName['app'].type, 'folder');
    assert.equal(byName['components'].type, 'folder');
    assert.equal(byName['index.js'].type, 'file');

    // Grandchildren of "src" (App.js, components/Button.tsx) are NOT returned.
    assert.ok(!names.includes('App.js'), 'grandchildren are never listed');
    assert.ok(!names.includes('Button.tsx'), 'grandchildren are never listed');

    // Exclusion rules still apply at depth 1.
    assert.ok(!names.includes('.env.local'), '.env.* never exposed');
    assert.ok(!names.includes('key.pem'), 'secret extensions never exposed');
    assert.ok(!names.includes('node_modules'), 'blocked names never exposed');
    assert.ok(!names.includes('lodash.js'), 'files inside blocked directories never exposed');
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
  }
});

test('workspace.list nested path "src/components" lists only its immediate children', async (t) => {
  const fixture = makeFixture();
  activateFixture(t);
  try {
    await actionGateway.activateWorkspace(fixture.root);

    const listed = await listViaGateway({ path: 'src/components' });
    assert.equal(listed.success, true);
    assert.equal(listed.data.path, 'src/components');

    const names = listed.data.entries.map((entry) => entry.name).sort();
    assert.deepEqual(names, ['Button.tsx', 'ui']);
    // No path separators: names are relative to the requested directory.
    assert.ok(!names.some((name) => name.includes(path.sep)));
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
  }
});

test('workspace.list rejects ../ traversal, absolute paths and blocked paths', async (t) => {
  const fixture = makeFixture();
  activateFixture(t);
  try {
    await actionGateway.activateWorkspace(fixture.root);

    // ../ escape.
    const traversal = await listViaGateway({ path: '..' });
    assert.equal(traversal.success, false);
    assert.match(traversal.error, /outside authorized workspace/i);

    const deepTraversal = await listViaGateway({ path: 'src/../../..' });
    assert.equal(deepTraversal.success, false);

    // Absolute path outside the active workspace.
    const absoluteOutside = await listViaGateway({ path: '/etc' });
    assert.equal(absoluteOutside.success, false);
    assert.match(absoluteOutside.error, /outside authorized workspace/i);

    // Blocked names anywhere in the path.
    const blocked = await listViaGateway({ path: 'src/node_modules' });
    assert.equal(blocked.success, false);
    assert.match(blocked.error, /blocked/i);

    const envDir = await listViaGateway({ path: '.env.local' });
    assert.equal(envDir.success, false);
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
  }
});

test('workspace.list refuses a symlink directory pointing outside the workspace', async (t) => {
  const fixture = makeFixture();
  activateFixture(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-e1-list-outside-'));
  try {
    await actionGateway.activateWorkspace(fixture.root);
    fs.writeFileSync(path.join(outside, 'outside-secret.txt'), 'outside\n');

    // Symlink inside the workspace pointing OUTSIDE: listing must be
    // refused, never resolved into the external directory.
    let symlinkCreated = true;
    try {
      fs.symlinkSync(outside, path.join(fixture.root, 'link-out'), 'dir');
    } catch (_) {
      symlinkCreated = false; // environment forbids symlinks; that case cannot leak
    }
    if (symlinkCreated) {
      const linked = await listViaGateway({ path: 'link-out' });
      assert.equal(linked.success, false);
      assert.match(linked.error, /outside authorized workspace/i);
    }

    // A symlinked FILE as the target is not a directory either.
    fs.symlinkSync(path.join(fixture.root, 'readme.md'), path.join(fixture.root, 'link-file'), 'file');
    const notDir = await listViaGateway({ path: 'link-file' });
    assert.equal(notDir.success, false);
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('workspace.list refuses a file path and a missing path', async (t) => {
  const fixture = makeFixture();
  activateFixture(t);
  try {
    await actionGateway.activateWorkspace(fixture.root);

    const asFile = await listViaGateway({ path: 'readme.md' });
    assert.equal(asFile.success, false);
    assert.match(asFile.error, /not a directory/i);

    const missing = await listViaGateway({ path: 'does-not-exist' });
    assert.equal(missing.success, false);
    assert.match(missing.error, /does not exist/i);
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
  }
});

