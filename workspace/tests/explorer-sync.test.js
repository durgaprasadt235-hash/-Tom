// E1.3 STEP 7 — Explorer synchronization regression tests (static frontend).
//
// Pins the TASK 2 root cause fix: renderCommandExplorer() used to rebuild the
// tree ONLY when the root changed, so identity-first activation (files := [])
// followed by same-root hydration silently dropped the file list. The guard
// now rebuilds when EITHER root OR files change, hydrations are sequenced so
// stale responses cannot overwrite newer state, and empty projects show an
// explicit notice. No DOM harness exists in the repo, so these assert the
// shipped source contract the same way the Step 6 / dropdown suites do.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');

function renderFn() {
  const start = appJs.indexOf('function renderCommandExplorer()');
  const end = appJs.indexOf('function renderCommandExplorerTree');
  assert.ok(start !== -1 && end !== -1 && end > start, 'render function found');
  return appJs.slice(start, end);
}

function refreshFn() {
  const start = appJs.indexOf('async function refreshCommandExplorerFromBackend');
  const end = appJs.indexOf('async function openCommandProject');
  assert.ok(start !== -1 && end !== -1 && end > start, 'refresh function found');
  return appJs.slice(start, end);
}

function treeFn() {
  const start = appJs.indexOf('function renderCommandExplorerTree');
  const end = appJs.indexOf('function buildCommandExplorerRow');
  assert.ok(start !== -1 && end !== -1 && end > start, 'tree function found');
  return appJs.slice(start, end);
}

test('initial page load hydrates Explorer files from GET /project', () => {
  assert.ok(appJs.includes('document.addEventListener("DOMContentLoaded", refreshCommandExplorerFromBackend'),
    'boot wires hydration to DOMContentLoaded');
  const fn = refreshFn();
  assert.ok(fn.includes('fetch("/project")'), 'hydration reads GET /project');
  assert.ok(fn.includes('applyProjectPayload(data.project, data.root, data.files)'),
    'hydration applies the backend files array');
});

test('same-root hydration rebuilds the tree (root cause fix)', () => {
  const fn = renderFn();
  assert.ok(fn.includes('commandExplorerFilesKey'), 'a files fingerprint exists');
  assert.ok(fn.includes('commandExplorerRenderedFilesKey !== filesKey'),
    'rebuild triggers on files change, not root change alone');
  assert.ok(fn.includes('commandExplorerRenderedRoot !== currentProjectInfo.root'),
    'root change still triggers a rebuild');
  assert.ok(fn.includes('renderCommandExplorerTree()'), 'guard reaches the tree builder');
});

test('A -> B -> A switching wipes stale rows and caches', () => {
  const fn = treeFn();
  assert.ok(fn.includes('files.replaceChildren()'), 'rebuild starts from an empty container');
  assert.ok(fn.includes('commandExplorerExpandedPaths = new Set()'), 'expansion state wiped');
  assert.ok(fn.includes('commandExplorerChildrenByPath = new Map()'), 'children cache wiped');
  const render = renderFn();
  assert.ok(render.includes('commandExplorerRenderedRoot = "";'),
    'disconnect resets the rendered root so a reconnect rebuilds');
});

test('folder expansion still goes through governed workspace.list', () => {
  assert.ok(appJs.includes('"workspace.list"'), 'expansion uses the governed tool');
  assert.ok(!treeFn().includes('fetch('), 'the pure tree renderer never fetches');
});

test('stale hydrations are dropped; failures keep the current project', () => {
  const fn = refreshFn();
  assert.ok(fn.includes('commandExplorerHydrationSeq'), 'hydrations are sequenced');
  assert.ok(fn.includes('if (sequence !== commandExplorerHydrationSeq) return;'),
    'a late older response is dropped');
  assert.ok(fn.includes('Keep whatever is currently displayed'),
    'failed refresh never clears the active workspace');
});

test('empty projects show an explicit empty state', () => {
  assert.ok(indexHtml.includes('id="commandExplorerEmptyFiles"'), 'empty-files notice exists');
  assert.ok(treeFn().includes('emptyFiles.hidden = files.childElementCount > 0'),
    'notice shows exactly when zero rows render');
});

test('redundant connected-state card stays removed', () => {
  for (const id of ['commandOpenProjectAgain', 'commandExplorerName', 'commandExplorerRoot']) {
    assert.ok(!indexHtml.includes('id="' + id + '"'), 'removed from markup: ' + id);
  }
  assert.ok(!appJs.includes('commandOpenProjectAgain'), 'no code references the removed button');
});
