// E1.1 — Open Project Activation.
//
// Focused tests for POST /workspace/open: the privileged local-only route
// that opens the native macOS picker (mocked here — never a real dialog)
// and passes the OS-selected path to the E0 lifecycle
// (actionGateway.activateWorkspace).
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

const serverModule = require('../server');
const { startServer, setWorkspaceOpenForTests, isLoopbackHost } = serverModule;
const actionGateway = require('../tools/action-gateway');
const workspaceRoot = require('../tools/workspace-root');
const workspacePicker = require('../tools/workspace-picker');

function makeWorkspace(name) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-e1-'));
  const root = path.join(parent, name);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', `${name}.txt`), `${name} workspace evidence\n`);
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

async function postWorkspaceOpen(base, { headers = {}, body = undefined } = {}) {
  const response = await fetch(`${base}/workspace/open`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let parsed = null;
  try {
    parsed = await response.json();
  } catch (_) {
    parsed = null;
  }
  return { status: response.status, body: parsed, headers: response.headers };
}

async function getProject(base) {
  const response = await fetch(`${base}/project`);
  return { status: response.status, body: await response.json() };
}

test('E1.1: isLoopbackHost accepts loopback forms and rejects remote hosts', () => {
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('127.9.9.9'), true);
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost('::1'), true);
  assert.equal(isLoopbackHost('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackHost('example.com'), false);
  assert.equal(isLoopbackHost('evil.com'), false);
  assert.equal(isLoopbackHost('192.168.1.10'), false);
  assert.equal(isLoopbackHost('10.0.0.5'), false);
  assert.equal(isLoopbackHost(''), false);
  assert.equal(isLoopbackHost(null), false);
});

test('E1.1: privileged route rejects cross-origin and client-path requests', async (t) => {
  const running = await startTestServer();
  t.after(() => new Promise((resolve) => running.server.close(resolve)));
  t.after(() => workspacePicker.clearPickerOverride());
  workspacePicker.setPickerOverride(async () => {
    throw new Error('picker must not run for rejected requests');
  });

  const crossOrigin = await postWorkspaceOpen(running.base, {
    headers: { Origin: 'https://evil.example.com' }
  });
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.body.ok, false);

  const clientPath = await postWorkspaceOpen(running.base, { body: { path: '/some/arbitrary/path' } });
  assert.equal(clientPath.status, 400);
  assert.equal(clientPath.body.ok, false);

  const allowedOrigin = await postWorkspaceOpen(running.base, {
    headers: { Origin: `http://127.0.0.1:${running.server.address().port}` }
  });
  assert.equal(allowedOrigin.status, 500);
  assert.notEqual(allowedOrigin.headers.get('access-control-allow-origin'), '*');
});

test('E1.1: cancellation returns { cancelled: true } without activation or generation change', async (t) => {
  const fixtureA = makeWorkspace('CancelA');
  const initialContext = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((resolve) => running.server.close(resolve)));
  t.after(() => workspacePicker.clearPickerOverride());
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initialContext.root) {
      await actionGateway.activateWorkspace(initialContext.root);
    }
  });
  try {
    const contextA = await actionGateway.activateWorkspace(fixtureA.root);
    workspacePicker.setPickerOverride(async () => ({ cancelled: true }));
    const cancelled = await postWorkspaceOpen(running.base);
    assert.equal(cancelled.status, 200);
    assert.deepEqual(cancelled.body, { ok: true, cancelled: true });
    assert.strictEqual(workspaceRoot.getWorkspaceContext(), contextA);
    assert.equal(workspaceRoot.getWorkspaceContext().generation, contextA.generation);
  } finally {
    fs.rmSync(fixtureA.parent, { recursive: true, force: true });
  }
});
test('E1.1: valid selection activates via E0; A -> B; invalid B keeps A', async (t) => {
  const fixtureA = makeWorkspace('ValidAlpha');
  const fixtureB = makeWorkspace('ValidBeta');
  const plain = makeWorkspace('PlainWidget');
  const initialContext = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((resolve) => running.server.close(resolve)));
  t.after(() => workspacePicker.clearPickerOverride());
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initialContext.root) {
      await actionGateway.activateWorkspace(initialContext.root);
    }
    await actionGateway.shutdown();
    if (previousRuntimePort === undefined) delete process.env.TOM_RUNTIME_WEB_PORT;
    else process.env.TOM_RUNTIME_WEB_PORT = previousRuntimePort;
  });
  try {
    workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: fixtureA.root }));
    const openedA = await postWorkspaceOpen(running.base);
    assert.equal(openedA.status, 200);
    assert.equal(openedA.body.ok, true);
    assert.equal(openedA.body.cancelled, false);
    assert.equal(openedA.body.project.name, 'ValidAlpha');
    assert.equal(openedA.body.project.root, fs.realpathSync(fixtureA.root));
    assert.ok(Number.isSafeInteger(openedA.body.generation));

    const projectA = await getProject(running.base);
    assert.equal(projectA.status, 200);
    assert.equal(projectA.body.project, openedA.body.project.name);
    assert.equal(projectA.body.root, openedA.body.project.root);

    workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: fixtureB.root }));
    const openedB = await postWorkspaceOpen(running.base);
    assert.equal(openedB.status, 200);
    assert.equal(openedB.body.project.name, 'ValidBeta');
    assert.equal(openedB.body.generation, openedA.body.generation + 1);
    const projectB = await getProject(running.base);
    assert.equal(projectB.body.project, 'ValidBeta');
    assert.equal(projectB.body.root, fs.realpathSync(fixtureB.root));

    workspacePicker.setPickerOverride(async () => ({
      cancelled: false, path: path.join(fixtureB.parent, 'does-not-exist')
    }));
    const beforeInvalid = workspaceRoot.getWorkspaceContext();
    const invalid = await postWorkspaceOpen(running.base);
    assert.equal(invalid.status, 422);
    assert.equal(invalid.body.ok, false);
    assert.strictEqual(workspaceRoot.getWorkspaceContext(), beforeInvalid);
    const projectAfterInvalid = await getProject(running.base);
    assert.equal(projectAfterInvalid.body.project, 'ValidBeta');

    workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: plain.root }));
    const openedPlain = await postWorkspaceOpen(running.base);
    assert.equal(openedPlain.status, 200);
    assert.equal(openedPlain.body.project.name, 'PlainWidget');
    assert.equal(openedPlain.body.project.root, fs.realpathSync(plain.root));

    const discovery = await actionGateway.executeTool('workspace.discover');
    assert.equal(discovery.success, true);
    assert.equal(discovery.data.workspace.root, fs.realpathSync(plain.root));
  } finally {
    for (const fixture of [fixtureA, fixtureB, plain]) {
      fs.rmSync(fixture.parent, { recursive: true, force: true });
    }
  }
});

test('E1.2-3: /project files come from the safe crawler — root level, exclusions, no symlinks', async (t) => {
  // Hardened source: GET /project → files is served by getProjectTree
  // (the ONE crawler in TOM), mapped to the existing { name, type } shape.
  // Proves: root-level only, blocked entries absent, symlinks not exposed,
  // and the response contract is unchanged.
  const fixture = makeWorkspace('TreeHarden');
  const initialContext = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((resolve) => running.server.close(resolve)));
  t.after(() => workspacePicker.clearPickerOverride());
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initialContext.root) {
      await actionGateway.activateWorkspace(initialContext.root);
    }
    await actionGateway.shutdown();
    if (previousRuntimePort === undefined) delete process.env.TOM_RUNTIME_WEB_PORT;
    else process.env.TOM_RUNTIME_WEB_PORT = previousRuntimePort;
  });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-e1-outside-'));
  try {
    const root = fixture.root;
    fs.writeFileSync(path.join(root, 'readme.md'), '# fixture\n');
    fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules\n');
    fs.mkdirSync(path.join(root, 'assets'));
    fs.writeFileSync(path.join(root, 'assets', 'nested.txt'), 'nested\n');
    fs.writeFileSync(path.join(root, '.env.local'), 'SECRET=1\n'); // blocked: .env.*
    fs.writeFileSync(path.join(root, 'key.pem'), 'not-really-a-key\n'); // blocked: secret extension
    // Blocked exact name from the crawler's BLOCKED_NAMES (copied into the
    // fixture so the repo itself stays clean).
    const blockedName = fs.readFileSync(path.join(__dirname, '..', 'skills-lock.json'));
    fs.writeFileSync(path.join(root, 'node_modules'), blockedName); // blocked: exact name
    // Symlink at the root pointing OUTSIDE the workspace: must never be exposed.
    fs.writeFileSync(path.join(outside, 'outside-secret.txt'), 'outside\n');
    let symlinkCreated = true;
    try {
      fs.symlinkSync(outside, path.join(root, 'link-out'), 'dir');
    } catch (_) {
      symlinkCreated = false; // environment forbids symlinks; that case cannot leak
    }

    workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: root }));
    const opened = await postWorkspaceOpen(running.base);
    assert.equal(opened.status, 200);
    assert.equal(opened.body.ok, true);

    const project = await getProject(running.base);
    assert.equal(project.status, 200);

    // 2. Response contract is compatible: { project, root, files } with
    //    files: [{ name, type: "file" | "folder" }] and nothing else.
    assert.equal(project.body.project, 'TreeHarden');
    assert.equal(project.body.root, fs.realpathSync(root));
    assert.ok(Array.isArray(project.body.files));
    for (const entry of project.body.files) {
      assert.deepEqual(Object.keys(entry).sort(), ['name', 'type']);
      assert.equal(typeof entry.name, 'string');
      assert.ok(entry.name.length > 0);
      assert.ok(entry.type === 'file' || entry.type === 'folder');
    }

    const names = project.body.files.map((entry) => entry.name).sort();
    const byName = Object.fromEntries(project.body.files.map((entry) => [entry.name, entry]));

    // 1. Root-level entries only, with the folder/file mapping preserved
    //    ("dir" from the crawler -> "folder" on the wire). `src` comes from
    //    the shared makeWorkspace fixture.
    assert.deepEqual(names, ['.gitignore', 'assets', 'readme.md', 'src']);
    assert.equal(byName['assets'].type, 'folder');
    assert.equal(byName['readme.md'].type, 'file');

    // 3. Blocked/excluded entries are absent; nested entries are absent too.
    assert.ok(!names.includes('.env.local'), '.env.* never exposed');
    assert.ok(!names.includes('key.pem'), 'secret extensions never exposed');
    assert.ok(!names.includes('node_modules'), 'blocked exact names never exposed');
    assert.ok(!names.some((name) => name.includes(path.sep)), 'no nested path is returned');

    // Symlinks are skipped by the crawler, never listed or followed.
    if (symlinkCreated) assert.ok(!names.includes('link-out'), 'symlinks are never exposed');
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('workspace.list executes through POST /tools/execute', async (t) => {
  // Governed surface check: the Explorer's future lazy-expand calls go
  // through the same Action Gateway route TOM Chat already uses.
  const fixture = makeWorkspace('WsList');
  const initialContext = workspaceRoot.getWorkspaceContext();
  const running = await startTestServer();
  t.after(() => new Promise((resolve) => running.server.close(resolve)));
  t.after(() => workspacePicker.clearPickerOverride());
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initialContext.root) {
      await actionGateway.activateWorkspace(initialContext.root);
    }
  });
  try {
    fs.writeFileSync(path.join(fixture.root, 'readme.md'), '# fixture\n');
    fs.mkdirSync(path.join(fixture.root, 'assets'));
    fs.writeFileSync(path.join(fixture.root, 'assets', 'logo.png'), 'png\n');

    workspacePicker.setPickerOverride(async () => ({ cancelled: false, path: fixture.root }));
    const opened = await postWorkspaceOpen(running.base);
    assert.equal(opened.status, 200);
    assert.equal(opened.body.ok, true);

    const response = await fetch(`${running.base}/tools/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'workspace.list', args: { path: '' } })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.tool, 'workspace.list');

    const names = body.data.entries.map((entry) => entry.name).sort();
    // Root listing: immediate children only (src/WsList.txt is a grandchild
    // and must not appear here).
    assert.deepEqual(names, ['assets', 'readme.md', 'src']);
    const byName = Object.fromEntries(body.data.entries.map((entry) => [entry.name, entry]));
    assert.equal(byName['assets'].type, 'folder');

    // Listing one level down: only the folder's immediate children.
    const nested = await fetch(`${running.base}/tools/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'workspace.list', args: { path: 'assets' } })
    });
    const nestedBody = await nested.json();
    assert.equal(nestedBody.success, true);
    assert.deepEqual(nestedBody.data.entries.map((entry) => entry.name), ['logo.png']);
  } finally {
    fs.rmSync(fixture.parent, { recursive: true, force: true });
  }
});

test('E1.1: duplicate picker requests get 409 while one is in flight', async (t) => {
  const running = await startTestServer();
  t.after(() => new Promise((resolve) => running.server.close(resolve)));
  t.after(() => workspacePicker.clearPickerOverride());
  workspacePicker.setPickerOverride(async () => ({ cancelled: true }));
  setWorkspaceOpenForTests(true);
  t.after(() => setWorkspaceOpenForTests(false));
  const duplicate = await postWorkspaceOpen(running.base);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.ok, false);
});

test('E1.1: frontend updates Explorer and Header only from backend-confirmed state', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(appJs.includes('function renderCommandExplorer()'), 'explorer renders from one function');
  assert.ok(appJs.includes('renderCommandExplorer()'), 'project projection drives the explorer');
  assert.ok(appJs.includes('applyProjectPayload(data.project, data.root'), 'success applies confirmed project');
  assert.ok(appJs.includes('fetch("/project")'), 'refresh hydrates from backend');
  const explorerSection = appJs.slice(appJs.indexOf('COMMAND EXPLORER'), appJs.indexOf('PROJECT DROPDOWN'));
  assert.ok(explorerSection.length > 0, 'explorer section found');
  assert.ok(!explorerSection.includes('localStorage.'), 'localStorage is never authoritative for the workspace');
  assert.ok(appJs.includes('if (commandOpenInFlight) return;'), 'duplicate clicks cannot overlap');
  assert.ok(indexHtml.includes('id="commandOpenProject"'), 'empty-state button exists');
  assert.ok(indexHtml.includes('id="commandExplorerConnected"'), 'connected state exists');
  // E1.3 STEP 7: the redundant connected-state info card (duplicate name,
  // path, second Open Project button) is removed — the heading, root row,
  // tree and header dropdown are the only project surfaces.
  assert.ok(!indexHtml.includes('id="commandOpenProjectAgain"'), 'redundant connected-state button removed');
  assert.ok(!indexHtml.includes('id="commandExplorerName"'), 'duplicate project name removed');
  assert.ok(!indexHtml.includes('id="commandExplorerRoot"'), 'absolute path removed from Explorer');
  // E1.2 replaced "no tree markup" with "root-level rows only" — see the
  // E1.2 test below for the full contract.
  assert.ok(indexHtml.includes('id="commandExplorerTree"'), 'connected state owns the root-level tree container');
});

test('E1.2: Explorer renders root-level rows from GET /project files only', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  // 4. Hydration retains the returned files array in currentProjectInfo.
  assert.ok(appJs.includes('files: Array.isArray(files) ? files : []'), 'applied payload retains files');
  assert.ok(appJs.includes('applyProjectPayload(data.project, data.root, data.files)'),
    'refresh hydrates files from GET /project');
  // 5. The renderer shapes those confirmed files into root-level rows.
  // Slice exactly the tree function so later functions (which do fetch)
  // cannot leak into the assertion.
  const treeFn = appJs.slice(
    appJs.indexOf('function renderCommandExplorerTree'),
    appJs.indexOf('setContextPanelPage("home")')
  );
  assert.ok(treeFn.includes('getElementById("commandExplorerFiles")'), 'renderer targets the files container');
  assert.ok(treeFn.includes('currentProjectInfo.files'), 'rows come from confirmed files');
  assert.ok(treeFn.includes('entry.type === "folder" ? "📁" : "📄"'), 'folders and files get distinct indicators');
  // Root level only: no recursion, no expansion.
  assert.ok(!treeFn.includes('readFile') && !treeFn.includes('fetch('), 'the renderer never touches the filesystem');
  // Names are inserted as text, never as markup.
  assert.ok(treeFn.includes('textContent = entry.name'), 'file names are injected as text only');
  // 6. A -> B: rows are cleared the moment the root changes, so no stale
  // rows from project A can outlive the switch. E1.3 STEP 7 widened the
  // guard to root-OR-files (same-root hydration must also rebuild), so
  // accept either the legacy root-only string or the widened guard.
  assert.ok(appJs.includes('commandExplorerRenderedRoot !== currentProjectInfo.root'),
    'a root change invalidates the rendered rows');
  assert.ok(appJs.includes('files.replaceChildren()'), 'rows are rebuilt, never merged');
  // 7. Empty workspace state is untouched by the tree.
  assert.ok(indexHtml.includes('id="commandExplorerEmpty"'), 'empty state still ships');
  assert.ok(indexHtml.includes('Open a project folder to view files and start working.'),
    'empty-state copy is unchanged');
});

test('E1.1: no hardcoded Drop path in E1 implementation', () => {
  for (const file of ['../tools/workspace-picker.js', '../public/app.js', '../public/index.html']) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.ok(!source.includes('/Users/tdurg/Projects/Drop'), file + ' has no hardcoded Drop path');
    assert.ok(!source.includes('>Drop<'), file + ' has no hardcoded Drop name');
  }
  const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const openSection = serverSource.slice(serverSource.indexOf('OPEN PROJECT (E1.1'));
  assert.ok(!openSection.includes('/Users/tdurg/Projects/Drop'), 'E1.1 server section has no Drop path');
});

test('E1.1: picker uses fixed osascript via execFile with no shell', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'workspace-picker.js'), 'utf8');
  assert.ok(source.includes("require('node:child_process')"), 'uses child_process');
  assert.ok(source.includes('execFile'), 'prefers execFile');
  assert.ok(!source.includes('shell: true') && !source.includes('shell:true'), 'never spawns with a shell');
  assert.ok(source.includes('/usr/bin/osascript'), 'invokes the system osascript');
  assert.ok(source.includes('POSIX path of (choose folder)'), 'AppleScript is fixed and static');
});
test('E1.1 correction: Explorer empty/connected states are mutually exclusive', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const styles = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  // 1. No project -> empty visible, connected hidden.
  // 2. Connected -> empty hidden, connected visible.
  // The renderer assigns hidden on BOTH containers from one boolean.
  assert.ok(appJs.includes('empty.hidden = isConnected;'), 'empty hides when connected');
  assert.ok(appJs.includes('connected.hidden = !isConnected;'), 'connected hides when empty');
  // Decision derives from the same backend-confirmed root (not name, not DOM).
  assert.ok(appJs.includes('currentProjectInfo &&'), 'decision guards the shared state object');
  assert.ok(appJs.includes('currentProjectInfo.root'), 'root is the connected signal');
  // Both states ship: empty has no hidden attr, connected ships hidden.
  assert.ok(indexHtml.includes('id="commandExplorerEmpty"'), 'empty-state container exists');
  assert.ok(indexHtml.includes('id="commandExplorerConnected" hidden'), 'connected-state container ships hidden');
  // E1.3 STEP 7: project switching happens in the header dropdown — the
  // redundant connected-state Open Project button is gone.
  assert.ok(!indexHtml.includes('id="commandOpenProjectAgain"'), 'connected state has no second Open Project action');
  // CSS must not override [hidden]: the class-level display:flex would
  // otherwise beat the UA [hidden] rule and show both states at once.
  const hiddenRule = styles.match(/[^{}]*\[hidden\][^{}]*\{[^}]*display:\s*none[^}]*\}/g) || [];
  assert.ok(hiddenRule.some((rule) => rule.includes('commandExplorerConnected') || rule.includes('commandExplorerEmpty')),
    'hidden Explorer containers are forced display:none over the class display rule');
  // 3/4/5. A->B, cancellation, and failure never replace identity except on
  // backend-confirmed success, so the visible state cannot flip spuriously.
  assert.ok(appJs.includes('applyProjectPayload(data.project.name, data.project.root, null)'),
    'identity changes only on backend-confirmed success');
  assert.ok(appJs.includes('if (data && data.cancelled) return;'), 'cancellation returns without touching state');
  // 6. Refresh hydration flows through the same projection.
  assert.ok(appJs.includes('refreshCommandExplorerFromBackend'), 'refresh hydrates through the same renderer');
  // 8. No hardcoded project names/paths in the Explorer surface.
  assert.ok(!indexHtml.includes('/Users/tdurg/Projects/Drop'), 'markup has no hardcoded Drop path');
  assert.ok(!appJs.slice(appJs.indexOf('function renderCommandExplorer')).split('COMMAND EXPLORER')[0].includes('Drop'),
    'renderer has no hardcoded Drop name');
});

test('E1.2 STEP 6 FIX: successful Open Project hydrates files from GET /project', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  // Slice exactly the activation handler so page-load / workspace-page
  // hydration (which also calls refresh) cannot leak into the assertion.
  const openFn = appJs.slice(
    appJs.indexOf('async function openCommandProject'),
    appJs.indexOf('// PROJECT DROPDOWN (E1.3 STEP 6)')
  );
  assert.ok(openFn.length > 0, 'activation handler exists');
  // 1. Identity is still applied first from the backend-confirmed
  //    { project: { name, root } } shape (files := [] via the null arg).
  const identityAt = openFn.indexOf('applyProjectPayload(data.project.name, data.project.root, null)');
  assert.ok(identityAt !== -1, 'success applies backend-confirmed identity with cleared files');
  // 2. The success branch then hydrates the new listing from GET /project.
  const refreshAt = openFn.indexOf('await refreshCommandExplorerFromBackend()');
  assert.ok(refreshAt !== -1, 'success hydrates the new listing from GET /project');
  assert.ok(refreshAt > identityAt, 'hydration runs after identity so rows match the new root');
  // 3. Exactly one success-path hydration: the else branch keeps its own
  //    fallback call, no new filesystem listing is introduced.
  const refreshCount = openFn.split('await refreshCommandExplorerFromBackend()').length - 1;
  assert.equal(refreshCount, 2, 'only the existing GET /project hydrator is used (success + fallback)');
  assert.ok(!openFn.includes('readdirSync') && !openFn.includes('getProjectTree'),
    'activation never lists the filesystem itself');
  // 4. Cancellation still returns before touching state: no clear, no fetch.
  const cancelAt = openFn.indexOf('if (data && data.cancelled) return;');
  assert.ok(cancelAt !== -1, 'cancellation returns silently');
  assert.ok(cancelAt < identityAt && cancelAt < refreshAt,
    'cancellation exits before any identity change or hydration');
  // 5. Failure semantics preserved: refreshCommandExplorerFromBackend keeps
  //    the displayed (cleared) state on error — stale rows are never restored.
  const refreshFn = appJs.slice(
    appJs.indexOf('async function refreshCommandExplorerFromBackend'),
    appJs.indexOf('async function openCommandProject')
  );
  assert.ok(refreshFn.includes('catch (_)'), 'hydration swallows fetch errors');
  assert.ok(refreshFn.includes('Keep whatever is currently displayed'),
    'failed hydration never restores stale rows');
});