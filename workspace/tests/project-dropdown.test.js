// E1.3 STEP 6 — Project dropdown UI contract (static frontend).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const stylesCss = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');

function dropdownRegion() {
  const start = appJs.indexOf('// PROJECT DROPDOWN (E1.3 STEP 6)');
  const end = appJs.indexOf('// Initial page load hydrates Explorer');
  assert.ok(start !== -1 && end !== -1 && end > start, 'dropdown region found');
  return appJs.slice(start, end);
}

test('selector is enabled with menu wiring and dropdown markup', () => {
  assert.ok(indexHtml.includes('id="projectSelector"'), 'button exists');
  const btn = /<button[^>]*id="projectSelector"[^>]*>/.exec(indexHtml)[0];
  assert.ok(!/disabled/.test(btn), 'button is enabled');
  assert.ok(btn.includes('aria-haspopup="menu"'), 'menu trigger');
  assert.ok(btn.includes('aria-controls="projectDropdown"'), 'controls dropdown');
  for (const id of ['projectDropdown', 'projectDropdownList', 'projectDropdownStatus', 'projectDropdownAttach']) {
    assert.ok(indexHtml.includes(`id="${id}"`), 'missing markup: ' + id);
  }
  assert.ok(indexHtml.includes('role="menu"'), 'dropdown menu role');
  assert.ok(indexHtml.includes('+ Attach Project'), 'attach action label');
});

test('projects load from GET /projects with E0-derived active marker', () => {
  const region = dropdownRegion();
  assert.ok(region.includes('fetch("/projects")'), 'reads registry listing');
  assert.ok(region.includes('entry.active === true'), 'active from projects[].active');
  assert.ok(region.includes('"✓"'), 'checkmark on active');
  assert.ok(!/data\.activeId|payload\.activeId|response\.activeId/.test(region), 'never trusts registry activeId');
  const loaderFns = region.slice(region.indexOf('async function loadProjectDropdown'), region.indexOf('function toggleProjectDropdown'));
  assert.ok(!/localStorage\.(get|set)Item/.test(loaderFns), 'localStorage never authoritative for projects');
});

test('attach registers without activating; cancel is silent', () => {
  const region = dropdownRegion();
  assert.ok(region.includes('fetch("/projects/attach"'), 'attach endpoint');
  assert.ok(region.includes('if (data && data.cancelled) return;'), 'cancel unchanged');
  assert.ok(region.includes('projectAttachBusy'), 'attach single-flight');
  const attachFn = region.slice(region.indexOf('async function attachDropdownProject'));
  const body = attachFn.slice(0, attachFn.indexOf('async function activateDropdownProject'));
  assert.ok(!body.includes('activateDropdownProject'), 'attach never activates');
  assert.ok(!body.includes('applyProjectPayload'), 'attach never touches Explorer');
});

test('selection activates by ID then re-hydrates Explorer and list', () => {
  const region = dropdownRegion();
  assert.ok(region.includes('/activate", { method: "POST" }'), 'ID activation');
  assert.ok(region.includes('encodeURIComponent(id)'), 'ID is encoded');
  assert.ok(region.includes('projectActivateInFlight'), 'activation single-flight');
  const fn = region.slice(region.indexOf('async function activateDropdownProject'));
  assert.ok(fn.includes('applyProjectPayload(data.project.name, data.project.root, null)'), 'identity applied');
  assert.ok(fn.includes('await refreshCommandExplorerFromBackend()'), 'Explorer re-hydrated');
  assert.ok(fn.includes('await refreshProjectDropdownAfterMutation()'), 'list refreshed');
  assert.ok(fn.includes('closeProjectDropdown(false)'), 'closes on success');
});

test('partial:true refreshes both authorities with a warning', () => {
  const region = dropdownRegion();
  const fn = region.slice(region.indexOf('async function activateDropdownProject'));
  assert.ok(fn.includes('data.partial === true'), 'partial branch exists');
  const branch = fn.slice(fn.indexOf('data.partial === true'), fn.indexOf('if (!response.ok)'));
  assert.ok(branch.includes('refreshProjectDropdownAfterMutation'), 'list re-read');
  assert.ok(branch.includes('refreshCommandExplorerFromBackend'), 'Explorer re-read');
  assert.ok(branch.includes('could not be saved'), 'non-destructive warning');
});

test('status errors, close behavior, and focus are wired', () => {
  const region = dropdownRegion();
  for (const code of [403, 404, 409, 410, 422]) {
    assert.ok(region.includes(`if (statusCode === ${code})`), 'handles ' + code);
  }
  assert.ok(region.includes('event.key === "Escape"'), 'Escape closes');
  assert.ok(region.includes('closeProjectDropdown(true)'), 'Escape returns focus');
  assert.ok(region.includes('dropdown.contains(event.target)'), 'outside click closes');
  assert.ok(region.includes('if (attach) attach.focus()'), 'focus moves into menu');
});

test('no duplicate requests and Open Project flow preserved', () => {
  const region = dropdownRegion();
  assert.ok(region.includes('if (projectDropdownLoading) return;'), 'list single-flight');
  const openFn = appJs.slice(appJs.indexOf('async function openCommandProject'), appJs.indexOf('// PROJECT DROPDOWN (E1.3 STEP 6)'));
  assert.ok(openFn.includes('fetch("/workspace/open"'), 'Open Project endpoint unchanged');
  assert.ok(openFn.includes('await refreshCommandExplorerFromBackend()'), 'Open Project hydration unchanged');
});

test('Explorer rendering untouched; dropdown styles ship', () => {
  const treeFn = appJs.slice(appJs.indexOf('function renderCommandExplorerTree'), appJs.indexOf('function buildCommandExplorerRow'));
  assert.ok(!treeFn.includes('/projects'), 'renderer stays registry-free');
  for (const sel of ['.project-selector-wrap', '.project-dropdown', '.project-dropdown-list', '.project-dropdown-item', '.project-dropdown-check', '.project-dropdown-attach']) {
    assert.ok(stylesCss.includes(sel), 'missing style: ' + sel);
  }
  assert.ok(stylesCss.includes('max-height: 260px'), 'list scrolls for large registries');
});
