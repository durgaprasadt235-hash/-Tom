// E1.2 STEP 6 — Explorer folder expand/collapse (frontend + contract).
//
// Locks in the VS Code-style lazy tree: every folder row carries a › / ⌄
// chevron, expansion calls the governed workspace.list tool through
// POST /tools/execute, collapse is pure frontend, children are cached by
// workspace-relative path (the node identity), a project switch wipes all
// expansion state, and the row list scrolls internally. No file opening,
// no selected-row behaviour, no writes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const publicDir = path.join(__dirname, '..', 'public');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const styles = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');

// The renderer region E1.2 Step 5 pins: renderCommandExplorerTree through
// setContextPanelPage("home"). It must stay fetch-free — expansion lives in
// its own function below that boundary.
const treeFn = appJs.slice(
  appJs.indexOf('function renderCommandExplorerTree'),
  appJs.indexOf('setContextPanelPage("home")')
);
const expandFn = appJs.slice(
  appJs.indexOf('async function loadCommandExplorerChildren'),
  appJs.indexOf('function renderCommandExplorerChildren')
);

function handlerBlock() {
  return appJs.slice(
    appJs.indexOf('commandExplorerFilesEl.addEventListener("click"'),
    appJs.indexOf('setContextPanelPage("home")')
  );
}

function rowFnSource() {
  return appJs.slice(
    appJs.indexOf('function buildCommandExplorerRow'),
    appJs.indexOf('// One delegated listener')
  );
}

test('every folder row gets a › / ⌄ chevron; the root row stays expanded', () => {
  const rowFn = rowFnSource();
  // Chevron exists on folder rows only, with the two spec glyphs.
  assert.ok(rowFn.includes('command-explorer-chevron'), 'folder rows own a chevron span');
  assert.ok(rowFn.includes('"⌄"') && rowFn.includes('"›"'),
    'expanded is ⌄ and collapsed is ›');
  assert.ok(rowFn.includes('entry.type === "folder"'),
    'the chevron is conditional on the entry being a folder');
  // Root project row: always rendered with the expanded glyph, never a
  // toggleable node — it is the permanently open project row.
  assert.ok(treeFn.includes('command-explorer-root-row'), 'root row still renders');
  assert.ok(treeFn.includes('rootName.textContent = "▼"'), 'root row keeps the expanded glyph');
  const rootFn = appJs.slice(
    appJs.indexOf('function renderCommandExplorerTree'),
    appJs.indexOf('buildCommandExplorerRow(entry, 0, files)')
  );
  assert.ok(!rootFn.includes('data-folder'), 'the root row is not a toggleable folder node');
});

test('expansion calls the governed workspace.list tool via POST /tools/execute', () => {
  assert.ok(expandFn.length > 0, 'the expansion function exists');
  assert.ok(expandFn.includes('fetch("/tools/execute"'), 'expansion goes through the Action Gateway route');
  assert.ok(expandFn.includes('method: "POST"'), 'the call is a POST');
  assert.ok(expandFn.includes('"workspace.list"'), 'the governed tool name is used');
  assert.ok(expandFn.includes('args: { path: folderPath }'),
    'the workspace-relative folder path is the listing argument');
  // Immediate children only: render the returned entries, nothing deeper.
  assert.ok(expandFn.includes('data.data.entries'), 'children come from the tool result');
  assert.ok(expandFn.includes('renderCommandExplorerChildren(folderPath, children, row, depth)'),
    'the listing is rendered under the clicked row');
  // The pure renderer never talks to the backend (Step 5 contract held).
  assert.ok(!treeFn.includes('fetch(') && !treeFn.includes('readFile'),
    'the renderer itself still never fetches');
});


test('collapse is pure frontend: no fetch in the click handler, cache kept', () => {
  const handlerFn = handlerBlock();
  assert.ok(handlerFn.length > 0, 'the delegated click handler exists');
  assert.ok(!handlerFn.includes('fetch('), 'clicking never fetches — collapse is free');
  assert.ok(handlerFn.includes('commandExplorerExpandedPaths.delete(folderPath)'),
    'collapse removes the path from the expanded set');
  assert.ok(handlerFn.includes('chevron.textContent = "›"'), 'collapse flips ⌄ back to ›');
  assert.ok(handlerFn.includes('children.replaceChildren()'),
    'collapse hides the descendants by emptying the children box');
  assert.ok(!handlerFn.includes('commandExplorerChildrenByPath.delete'),
    'the loaded children stay cached for the next expand');
  // The cache check makes re-expand a pure render, not a network call.
  assert.ok(expandFn.includes('const cached = commandExplorerChildrenByPath.get(folderPath);'),
    'the loader consults the cache first');
  assert.ok(expandFn.indexOf('const cached') < expandFn.indexOf('fetch('),
    'a cached folder returns before any fetch is issued');
});

test('nested folders expand recursively through composed relative paths', () => {
  assert.ok(expandFn.includes('path: folderPath + "/" + entry.name'),
    'each child node identity is its workspace-relative path — nesting composes');
  // Rebuilding a folder row re-renders its cached subtree, so a parent
  // re-expand brings every already-loaded level back at once.
  assert.ok(rowFnSource().includes('buildCommandExplorerRow(child, depth + 1, children)'),
    'cached children rebuild recursively one level deeper');
  assert.ok(rowFnSource().includes('row.dataset.folder ='), 'the row carries its workspace-relative identity');
  assert.ok(rowFnSource().includes('row.style.paddingLeft = "calc(var(--command-space-6) + "'),
    'each depth level indents its rows');
  assert.ok(handlerBlock().includes('Number(row.dataset.depth || 0)'),
    'expansion passes the row depth so children land one level deeper');
});

test('workspace-relative paths are the node identity for expand and collapse', () => {
  assert.ok(handlerBlock().includes('const folderPath = row.dataset.folder;'),
    'clicks resolve the node by its path');
  assert.ok(treeFn.includes('buildCommandExplorerRow(entry, 0, files)'),
    'root rows are built from confirmed files at depth 0');
  assert.ok(expandFn.includes('args: { path: folderPath }'),
    'the same path is the workspace.list argument');
  // Only folder rows carry identity; file rows never do.
  assert.ok(rowFnSource().includes('entry.type === "folder"'),
    'the identity attribute is set only for folders');
  assert.ok(!appJs.includes('dataset.file'), 'file rows carry no identity');
});

test('files stay display-only: clicking a file does nothing', () => {
  // The delegated listener only matches folder rows.
  assert.ok(handlerBlock().includes('closest(".command-explorer-row[data-folder]")'),
    'the click target must be a folder row');
  assert.ok(handlerBlock().includes('if (!row) return;'),
    'anything else (file rows, gaps) returns immediately');
  // File rows are plain divs with no inline handler and no click affordance.
  assert.ok(!rowFnSource().includes('addEventListener'), 'rows are built without individual listeners');
  assert.ok(!rowFnSource().includes('openWorkspaceFile') && !rowFnSource().includes('readFile'),
    'the tree never opens a file');
  assert.ok(!styles.includes('.command-explorer-row { cursor: pointer'),
    'rows are not painted as clickable links');
});

test('a project switch A -> B clears all expanded and cached folder state', () => {
  // Both structures live in the renderer's scope and are reset before the
  // new root's rows are built, so A's state cannot leak into B.
  assert.ok(treeFn.includes('commandExplorerExpandedPaths = new Set()'),
    'the expanded set is reset on root change');
  assert.ok(treeFn.includes('commandExplorerChildrenByPath = new Map()'),
    'the children cache is reset on root change');
  const resetIndex = treeFn.indexOf('commandExplorerChildrenByPath = new Map()');
  const rebuildIndex = treeFn.indexOf('buildCommandExplorerRow(entry, 0, files)');
  assert.ok(resetIndex !== -1 && rebuildIndex !== -1 && resetIndex < rebuildIndex,
    'the wipe happens before any new row is built');
  // Identity is rooted at the current workspace: no absolute paths cached.
  assert.ok(!appJs.includes('data.absolutePath') && !appJs.includes('entry.absolutePath'),
    'no absolute paths are retained as identity');
});

test('the row list scrolls internally when the tree exceeds the panel', () => {
  const filesRule = styles.match(/\.command-explorer-files \{[^}]*\}/);
  assert.ok(filesRule, '.command-explorer-files rule exists');
  assert.match(filesRule[0], /overflow-y: auto/, 'the row list is the scroll owner');
  assert.match(filesRule[0], /min-height: 0/, 'the row list may shrink below its content height');
  assert.match(filesRule[0], /flex: 1 1 auto/, 'the row list fills the capped panel');
  // The Explorer panel keeps its cap so Task Intelligence is never crowded out.
  const explorerRule = styles.match(/\.command-explorer \{[^}]*\}/);
  assert.ok(explorerRule && explorerRule[0].includes('max-height: 45%'),
    'the Explorer panel stays height-capped');
  // Nothing else on the page becomes a second scroll owner.
  const connectedRule = styles.match(/\.command-explorer-connected \{[^}]*\}/);
  assert.ok(connectedRule && connectedRule[0].includes('overflow: hidden'),
    'the connected block clips; only the row list scrolls');
  assert.ok(indexHtml.includes('id="commandExplorerFiles"'), 'the row container ships');
});

test('the governed route serves workspace.list for the expansion contract', async (t) => {
  const previousRuntimePort = process.env.TOM_RUNTIME_WEB_PORT;
  const freePortProbe = spawnSync(process.execPath, ['-e', [
    "const net = require('node:net');",
    "const server = net.createServer();",
    "server.listen(0, '127.0.0.1', () => { process.stdout.write(String(server.address().port)); server.close(); });"
  ].join('\n')], { encoding: 'utf8' });
  assert.equal(freePortProbe.status, 0, freePortProbe.stderr || 'Could not reserve a fixture runtime port');
  process.env.TOM_RUNTIME_WEB_PORT = freePortProbe.stdout.trim();

  const serverModule = require('../server');
  const { startServer } = serverModule;
  const actionGateway = require('../tools/action-gateway');
  const workspaceRoot = require('../tools/workspace-root');

  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-e12s6-'));
  const root = path.join(parent, 'Step6');
  fs.mkdirSync(path.join(root, 'src', 'components', 'auth'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'index.js'), 'export default 1;\n');
  fs.writeFileSync(path.join(root, 'src', 'components', 'auth', 'login.js'), 'export const login = 1;\n');
  const initialContext = workspaceRoot.getWorkspaceContext();
  t.after(async () => {
    if (workspaceRoot.getWorkspaceContext().root !== initialContext.root) {
      await actionGateway.activateWorkspace(initialContext.root);
    }
    await actionGateway.shutdown();
    // Restore the env var the way the E1.1 contract test does. Assigning the
    // captured value unconditionally would coerce an absent value to the
    // literal string "undefined" and break the deferred activation reads.
    if (previousRuntimePort === undefined) delete process.env.TOM_RUNTIME_WEB_PORT;
    else process.env.TOM_RUNTIME_WEB_PORT = previousRuntimePort;
  });
  await actionGateway.activateWorkspace(root);
  const server = startServer(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  // The exact call the Explorer makes when "src" is clicked.
  const listed = await fetch(`${base}/tools/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'workspace.list', args: { path: 'src' } })
  });
  const body = await listed.json();
  assert.equal(listed.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.tool, 'workspace.list');
  const names = body.data.entries.map((entry) => entry.name).sort();
  assert.deepEqual(names, ['components', 'index.js'], 'only src immediate children are returned');
  assert.equal(body.data.entries.find((entry) => entry.name === 'components').type, 'folder');
  assert.equal(body.data.entries.find((entry) => entry.name === 'index.js').type, 'file');

  // Nested expansion: "src/components" lists only its own children.
  const nested = await fetch(`${base}/tools/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'workspace.list', args: { path: 'src/components' } })
  });
  const nestedBody = await nested.json();
  assert.equal(nestedBody.success, true);
  assert.deepEqual(nestedBody.data.entries.map((entry) => entry.name), ['auth']);
  assert.equal(nestedBody.data.entries[0].type, 'folder');
});
