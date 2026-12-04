// UI status-colour contract.
//
// The neutral white shell is intentional, but a status indicator that renders
// every state in the same grey communicates nothing. This locks in: semantic
// tokens stay distinct, every status class the JS emits has a rule, and the
// palette is declared in exactly one place per file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const styles = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');
const topologyCss = fs.readFileSync(path.join(publicDir, 'topology.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');

// Minimal rule parser: [{ selector, body }] with comments stripped.
function rules(source) {
  const src = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open === -1) break;
    const selector = src.slice(i, open).trim().replace(/\s+/g, ' ');
    let depth = 1, j = open + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') depth--;
      j++;
    }
    if (selector) out.push({ selector, body: src.slice(open + 1, j - 1) });
    i = j;
  }
  return out;
}

const styleRules = rules(styles);
const topoRules = rules(topologyCss);

function declarationsFor(selector, list) {
  const found = [];
  for (const rule of list) {
    if (rule.selector.split(',').map((s) => s.trim()).includes(selector)) found.push(rule.body);
  }
  return found.join(';');
}

function token(name) {
  const match = styles.match(new RegExp('--' + name + ':\\s*([^;]+);'));
  return match ? match[1].trim() : null;
}

test('semantic status tokens are distinct, so state stays readable', () => {
  const success = token('success');
  const warning = token('warning');
  const danger = token('danger');
  assert.ok(success && warning && danger, 'all three semantic tokens are declared');
  assert.notEqual(success, warning, 'success and warning must differ');
  assert.notEqual(warning, danger, 'warning and danger must differ');
  assert.notEqual(success, danger, 'success and danger must differ');
  // Not the collapsed grey the re-skin introduced.
  for (const value of [success, warning, danger]) assert.notEqual(value, '#666666');
});

test('the palette is declared in one place only', () => {
  for (const name of ['--bg', '--text', '--muted', '--border', '--soft', '--success', '--warning', '--danger']) {
    const declarations = styleRules
      .filter((r) => r.selector === ':root')
      .flatMap((r) => (r.body.match(new RegExp(name + '\\s*:', 'g')) || []));
    assert.equal(declarations.length, 1, name + ' must be declared exactly once (found ' + declarations.length + ')');
  }
});

test('every status class the UI emits has a meaningful rule', () => {
  // Classes the UI actually emits for status display.
  const emitted = new Set();
  for (const m of appJs.matchAll(/"status-dot " \+ \(?[^?]*\? "(\w+)" : "(\w+)"/g)) {
    emitted.add('.status-dot.' + m[1]);
    emitted.add('.status-dot.' + m[2]);
  }
  for (const m of indexHtml.matchAll(/class="status-dot (\w+)"/g)) emitted.add('.status-dot.' + m[1]);
  assert.ok(emitted.size >= 2, 'found emitted status classes: ' + [...emitted].join(', '));

  for (const selector of emitted) {
    const body = declarationsFor(selector, styleRules);
    assert.ok(body, selector + ' has no rule in styles.css');
    assert.match(body, /var\(--(success|warning|danger)\)/, selector + ' does not use a semantic token');
  }
});

test('status families reference the semantic tokens, not grey literals', () => {
  const families = [
    '.status-dot.healthy', '.status-dot.warning', '.status-dot.degraded', '.status-dot.error',
    '.plugin-status-badge.healthy', '.plugin-status-badge.warning', '.plugin-status-badge.error',
    '.global-status[data-state="healthy"]', '.global-status[data-state="warning"]',
    '.global-status[data-state="degraded"]', '.global-status[data-state="error"]',
    '.activity-badge.success', '.activity-badge.warning',
    '.knowledge-icon.rules', '.knowledge-icon.errors'
  ];
  for (const selector of families) {
    const body = declarationsFor(selector, styleRules);
    assert.ok(body, selector + ' has no rule');
    assert.match(body, /var\(--(success|warning|danger)\)/, selector + ' is not token-driven');
  }
  // Error states must not be painted with the warning token.
  assert.match(declarationsFor('.status-dot.error', styleRules), /var\(--danger\)/);
  assert.match(declarationsFor('.knowledge-icon.errors', styleRules), /var\(--danger\)/);
});

test('each status family is declared exactly once in styles.css', () => {
  const count = (selector) => styleRules.filter((r) =>
    r.selector.split(',').map((s) => s.trim()).includes(selector)).length;
  for (const selector of ['.status-dot.healthy', '.status-dot.warning', '.status-dot.error',
    '.status-dot.degraded', '.global-status[data-state="degraded"]', ':root']) {
    assert.equal(count(selector), 1, selector + ' declared ' + count(selector) + ' times');
  }
});

test('topology state colours stay distinct and the override block is gone', () => {
  const stateColor = (selector) => {
    const match = declarationsFor(selector, topoRules).match(/--state-color:\s*([^;]+)/);
    return match ? match[1].trim() : null;
  };
  const connected = stateColor('#topology .state-connected');
  const working = stateColor('#topology .state-working');
  const warning = stateColor('#topology .state-warning');
  const error = stateColor('#topology .state-error');
  const absent = stateColor('#topology .state-not_connected');
  const values = [connected, working, warning, error, absent];
  assert.ok(values.every(Boolean), 'every topology state declares --state-color');
  assert.equal(new Set(values).size, values.length, 'topology states must be distinguishable: ' + values.join(' '));
  assert.equal(connected, token('success'), 'connected reuses the success token value');
  assert.equal(error, token('danger'), 'error reuses the danger token value');
  for (const value of values) assert.notEqual(value, '#666666', 'grey is reserved for the absent state');

  // The duplicated second-pass override block no longer exists.
  const selectors = topoRules.map((r) => r.selector);
  const duplicates = [...new Set(selectors.filter((s, i) => selectors.indexOf(s) !== i))];
  assert.deepEqual(duplicates, [], 'topology.css must not redeclare a selector: ' + duplicates.join(' | '));
  assert.ok(!topologyCss.includes('#topoEdges .state-working path { stroke-dasharray: none;'),
    'the blunt motion-disabling override was removed');
  assert.equal(new Set(selectors).size, selectors.length, 'every topology selector is declared once');
});

