// Task Intelligence WORKSPACE summary (Root / Git branch).
//
// The summary is a projection of the CURRENT task's workspace.discover
// evidence: the UI must derive Root and Git branch from evidence the task
// already returned, and must keep its existing placeholders when that
// evidence is missing, bounded or absent.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const { workspaceSummary, discoveryPayload, WORKSPACE_SUMMARY_DEFAULTS,
  contextPanelPage, planSteps, evidenceCards, toolRows,
  EVIDENCE_DISPLAY_LIMIT, CONTEXT_PAGE_LABELS } = require('../public/task-intelligence');

// Synthetic evidence: no real project path, branch or name may be baked in.
const ROOT = '/srv/apps/example-service';
const OTHER_ROOT = '/opt/checkout/consumer-api';
const BRANCH = 'release-2026-03';
const OTHER_BRANCH = 'feature/workspace-summary';

function discoveryEvidence(data) {
  return [{ tool: 'workspace.discover', args: {}, success: true, data }];
}

function discoveryData(overrides = {}) {
  return {
    version: 'workspace-discovery-v1',
    generatedAt: '2026-01-01T00:00:00.000Z',
    workspace: { name: 'example-service', root: ROOT, configured: true, source: 'configured' },
    repository: { git: true, branch: BRANCH, dirty: false, changedPathCount: 0 },
    languages: [],
    frameworks: [],
    packageManagers: [],
    importantDirectories: [],
    composition: { fileCount: 12, directoryCount: 3 },
    evidence: [],
    truncated: false,
    errors: [],
    ...overrides
  };
}

test('successful workspace discovery populates Root from the discovery payload', () => {
  const summary = workspaceSummary(discoveryEvidence(discoveryData()));
  assert.equal(summary.root, ROOT);
});

test('successful workspace discovery populates Git branch from repository evidence', () => {
  const summary = workspaceSummary(discoveryEvidence(discoveryData()));
  assert.equal(summary.branch, BRANCH);
});

test('Root and Git branch render dynamically for other values', () => {
  const summary = workspaceSummary(discoveryEvidence(discoveryData({
    workspace: { name: 'consumer-api', root: OTHER_ROOT, configured: false, source: 'legacy-default' },
    repository: { git: true, branch: OTHER_BRANCH, dirty: true, changedPathCount: 3 }
  })));
  assert.equal(summary.root, OTHER_ROOT);
  assert.equal(summary.branch, OTHER_BRANCH);
});

test('a discovery payload whose own tree walk was truncated still projects', () => {
  // `truncated` is a discovery field (tree walk), NOT the bounded-evidence
  // marker, so it must not be mistaken for unusable evidence.
  const summary = workspaceSummary(discoveryEvidence(discoveryData({ truncated: true })));
  assert.equal(summary.root, ROOT);
  assert.equal(summary.branch, BRANCH);
});

test('non-discovery tasks retain the existing fallback behavior', () => {
  const defaults = { root: 'Not loaded', branch: 'Not checked' };
  assert.deepEqual(WORKSPACE_SUMMARY_DEFAULTS, defaults);

  // Other tools only.
  assert.deepEqual(
    workspaceSummary([{ tool: 'git.status', success: true, data: { branch: BRANCH, root: ROOT } }]),
    defaults
  );
  // Failed discovery is not evidence.
  assert.deepEqual(
    workspaceSummary([{ tool: 'workspace.discover', success: false, error: 'discovery failed' }]),
    defaults
  );
  // Empty and missing evidence.
  assert.deepEqual(workspaceSummary([]), defaults);
  assert.deepEqual(workspaceSummary(undefined), defaults);
  assert.deepEqual(workspaceSummary('not-an-array'), defaults);
});


test('missing or partial discovery evidence fails gracefully', () => {
  const defaults = { root: 'Not loaded', branch: 'Not checked' };

  // Bounded evidence: { truncated: true, preview: "<text>" } has no sections
  // and is never parsed.
  const bounded = discoveryEvidence({ truncated: true, preview: '{"version":"workspace-discovery-v1"' });
  assert.equal(discoveryPayload(bounded), null);
  assert.deepEqual(workspaceSummary(bounded), defaults);

  // Root present, repository missing or non-Git.
  const rootOnly = discoveryEvidence({ version: 'workspace-discovery-v1', workspace: { root: ROOT } });
  assert.equal(workspaceSummary(rootOnly).root, ROOT);
  assert.equal(workspaceSummary(rootOnly).branch, defaults.branch);

  const nonGit = discoveryEvidence(discoveryData({
    repository: { git: false, branch: null, dirty: null, error: 'git-unavailable' }
  }));
  assert.equal(workspaceSummary(nonGit).root, ROOT);
  assert.equal(workspaceSummary(nonGit).branch, defaults.branch);

  // Branch only, blank values, and non-object data.
  const branchOnly = discoveryEvidence({ workspace: { root: '   ' }, repository: { git: true, branch: OTHER_BRANCH } });
  assert.equal(workspaceSummary(branchOnly).root, defaults.root);
  assert.equal(workspaceSummary(branchOnly).branch, OTHER_BRANCH);
  assert.deepEqual(workspaceSummary(discoveryEvidence('a string payload')), defaults);
  assert.deepEqual(workspaceSummary(discoveryEvidence({ workspace: null })), defaults);
});

test('task-intelligence.js: UMD, no scan, no hardcoded project values', () => {
  const source = fs.readFileSync(path.join(publicDir, 'task-intelligence.js'), 'utf8');
  assert.ok(source.includes('module.exports = api'), 'Node/UMD export for tests');
  assert.ok(source.includes('root.TomIntelligence = api'), 'browser global export');
  // Read-only projection only: no request, no tool execution, no scan.
  assert.ok(!/\bfetch\s*\(/.test(source), 'issues no request');
  assert.ok(!/executeTool|actionGateway|discoverWorkspace/.test(source), 'performs no scan');
  for (const hardcoded of ['/Users/tdurg', 'Drop', 'DROP', 'main']) {
    assert.ok(!source.includes(hardcoded), 'no hardcoded project value: ' + hardcoded);
  }
});

test('index.html + app.js: the summary is projected into the WORKSPACE group', () => {
  // Both values are addressable and ship the historical placeholders.
  assert.ok(indexHtml.includes('id="ctxCommandRoot">Not loaded<'), 'Root placeholder preserved');
  assert.ok(indexHtml.includes('id="ctxCommandGitBranch">Not checked<'), 'Git branch placeholder preserved');

  // The helper loads before app.js, which consumes it.
  const helperIndex = indexHtml.indexOf('src="/task-intelligence.js"');
  const appIndex = indexHtml.indexOf('src="/app.js"');
  assert.ok(helperIndex !== -1, 'task-intelligence.js is served');
  assert.ok(helperIndex < appIndex, 'task-intelligence.js must load before app.js');

  assert.ok(appJs.includes('function projectWorkspaceSummary(data = {})'), 'projection helper exists');
  assert.ok(appJs.includes('window.TomIntelligence.workspaceSummary(data.toolEvidence)'),
    'projects from the response tool evidence');
  assert.ok(appJs.includes('setContextText("ctxCommandRoot", summary.root)'), 'Root written');
  assert.ok(appJs.includes('setContextText("ctxCommandGitBranch", summary.branch)'), 'Git branch written');
  // Guarded: a render without evidence never wipes projected values.
  assert.ok(appJs.includes('if (!Array.isArray(data.toolEvidence)) return;'), 'projection is evidence-guarded');
  // The projection runs inside the existing Task Intelligence renderer.
  const renderStart = appJs.indexOf('function renderCommandContext(data = {}) {');
  assert.ok(renderStart !== -1, 'renderCommandContext found');
  const renderHead = appJs.slice(renderStart, renderStart + 2000);
  assert.ok(renderHead.includes('projectWorkspaceSummary(data);'), 'renderer projects the summary');
  // The projection adds no new network call.
  assert.ok(!/function projectWorkspaceSummary[\s\S]{0,500}fetch/.test(appJs), 'projection issues no request');
});

// ---------------------------------------------------------------------
// Renderer coverage: pure view models behind PLAN / EVIDENCE / TOOLS and
// the context-page router. No DOM, no source-text regexes.
// ---------------------------------------------------------------------

test('context-page routing selects the visible pages and the panel heading', () => {
  const pageKeys = ['home', 'command', 'workspace', 'marketplace installed marketplaceDetail', 'settings'];

  const command = contextPanelPage('command', pageKeys);
  assert.deepEqual(command.visibleIndexes, [1]);
  assert.deepEqual([command.title, command.subtitle], ['Task Intelligence', 'Current task context']);

  // A page listed in several context-pages groups shows exactly one section.
  assert.deepEqual(contextPanelPage('installed', pageKeys).visibleIndexes, [3]);
  assert.equal(contextPanelPage('installed', pageKeys).title, 'Connection Inspector');
  assert.deepEqual(contextPanelPage('marketplaceDetail', pageKeys).visibleIndexes, [3]);

  // Unknown targets fall back to the home labels and show nothing.
  const unknown = contextPanelPage('nope', pageKeys);
  assert.deepEqual(unknown.visibleIndexes, []);
  assert.deepEqual([unknown.title, unknown.subtitle], CONTEXT_PAGE_LABELS.home);

  assert.deepEqual(contextPanelPage('home', []).visibleIndexes, []);
  assert.deepEqual(contextPanelPage('home', undefined).visibleIndexes, []);
});

test('every context page declared in index.html has a routing label', () => {
  const declared = new Set();
  for (const m of indexHtml.matchAll(/data-context-pages?="([^"]+)"/g)) {
    m[1].split(/\s+/).forEach((page) => declared.add(page));
  }
  assert.ok(declared.size >= 10, 'index.html declares the context pages');
  for (const page of declared) {
    assert.ok(CONTEXT_PAGE_LABELS[page], 'no panel label for context page: ' + page);
  }
  // Nav targets must resolve to a context page too.
  for (const m of appJs.matchAll(/activatePage\("([a-zA-Z]+)"\)/g)) {
    assert.ok(CONTEXT_PAGE_LABELS[m[1]], 'activatePage target without a panel label: ' + m[1]);
  }
});

test('PLAN maps steps to Completed / Failed / Planned / Waiting for approval', () => {
  const plan = {
    intent: 'inspect_workspace',
    steps: [{ tool: 'workspace.discover' }, { tool: 'git.status' }, { tool: 'vscode.file.read' }, { tool: 'terminal.run' }, {}]
  };
  const evidence = [
    { tool: 'workspace.discover', success: true, data: { version: 'workspace-discovery-v1' } },
    { tool: 'git.status', success: false, error: 'git failed' },
    { tool: 'terminal.run', success: false, data: { status: 'pending_approval' } }
  ];

  assert.deepEqual(planSteps(plan, evidence), [
    { tool: 'workspace.discover', state: 'Completed' },
    { tool: 'git.status', state: 'Failed' },
    { tool: 'vscode.file.read', state: 'Planned' },
    { tool: 'terminal.run', state: 'Waiting for approval' },
    { tool: 'Step', state: 'Planned' }
  ]);

  assert.deepEqual(planSteps(null, []), []);
  assert.deepEqual(planSteps({ steps: [] }, []), []);
  assert.deepEqual(planSteps({ steps: [{ tool: 'a' }] }, undefined), [{ tool: 'a', state: 'Planned' }]);
});

test('EVIDENCE renders one card per tool and caps the displayed payload', () => {
  const [card] = evidenceCards([{ tool: 'workspace.discover', success: true, data: { workspace: { root: ROOT } } }]);
  assert.equal(card.title, 'workspace.discover · Succeeded');
  assert.equal(card.truncated, false);
  assert.ok(card.detail.includes(ROOT));

  // Display cap: the payload is cut and marked, never silently dropped.
  const [bigCard] = evidenceCards([{ tool: 'git.log', success: true, data: { lines: 'x'.repeat(6000) } }]);
  assert.equal(bigCard.truncated, true);
  assert.ok(bigCard.detail.endsWith('\n… evidence truncated'));
  assert.equal(bigCard.detail.length, EVIDENCE_DISPLAY_LIMIT + '\n… evidence truncated'.length);
  assert.equal(EVIDENCE_DISPLAY_LIMIT, 1800);

  // Failures surface the error and the failed state.
  const [failed] = evidenceCards([{ tool: 'git.status', success: false, error: 'not a repo' }]);
  assert.equal(failed.title, 'git.status · Failed');
  assert.ok(failed.detail.includes('not a repo'));

  // Unserialisable payloads degrade instead of throwing.
  const cyclic = { tool: 'x', success: true, data: null };
  cyclic.data = { self: null };
  cyclic.data.self = cyclic.data;
  assert.equal(evidenceCards([cyclic])[0].detail, 'Evidence could not be displayed.');

  assert.deepEqual(evidenceCards([]), []);
  assert.deepEqual(evidenceCards(undefined), []);
});

test('TOOLS rows show the activity label with its result state', () => {
  const evidence = [
    { tool: 'workspace.discover', success: true, data: {} },
    { tool: 'git.diff', success: false, error: 'boom' }
  ];
  assert.deepEqual(
    toolRows(['workspace.discover', 'git.diff', 'ghost.tool'], evidence, ['Discovering workspace...', 'Reading Git diff...']),
    [
      { label: 'Discovering workspace...', state: 'Succeeded' },
      { label: 'Reading Git diff...', state: 'Failed' },
      { label: 'ghost.tool', state: 'Status not returned' }
    ]
  );

  // No activity label falls back to the tool name.
  assert.deepEqual(toolRows(['git.status'], evidence, []), [{ label: 'git.status', state: 'Status not returned' }]);
  assert.deepEqual(toolRows([], evidence, []), []);
  assert.deepEqual(toolRows(undefined, undefined, undefined), []);
});

test('a real /chat response drives plan, evidence, tools and the workspace summary together', () => {
  // The verified discovery outcome, shaped exactly like a /chat response.
  const discoveryResponse = {
    provider: 'nvidia',
    executionPlan: { intent: 'inspect_workspace', steps: [{ tool: 'workspace.discover', args: {}, riskLevel: 'read' }] },
    toolEvidence: [{ tool: 'workspace.discover', args: {}, success: true, data: discoveryData() }],
    toolActivity: ['Discovering workspace...'],
    toolsUsed: ['workspace.discover']
  };
  assert.deepEqual(planSteps(discoveryResponse.executionPlan, discoveryResponse.toolEvidence), [
    { tool: 'workspace.discover', state: 'Completed' }
  ]);
  assert.equal(evidenceCards(discoveryResponse.toolEvidence)[0].title, 'workspace.discover · Succeeded');
  assert.deepEqual(toolRows(discoveryResponse.toolsUsed, discoveryResponse.toolEvidence, discoveryResponse.toolActivity), [
    { label: 'Discovering workspace...', state: 'Succeeded' }
  ]);
  assert.deepEqual(workspaceSummary(discoveryResponse.toolEvidence), { root: ROOT, branch: BRANCH });

  // The verified negative control: a git task leaves the workspace summary empty.
  const gitResponse = {
    executionPlan: { intent: 'inspect_git', steps: [{ tool: 'git.status' }, { tool: 'git.diff' }] },
    toolEvidence: [{ tool: 'git.status', success: true, data: { branch: BRANCH } }, { tool: 'git.diff', success: true, data: {} }],
    toolActivity: ['Checking Git status...', 'Reading Git diff...'],
    toolsUsed: ['git.status', 'git.diff']
  };
  assert.deepEqual(planSteps(gitResponse.executionPlan, gitResponse.toolEvidence), [
    { tool: 'git.status', state: 'Completed' },
    { tool: 'git.diff', state: 'Completed' }
  ]);
  assert.deepEqual(toolRows(gitResponse.toolsUsed, gitResponse.toolEvidence, gitResponse.toolActivity), [
    { label: 'Checking Git status...', state: 'Succeeded' },
    { label: 'Reading Git diff...', state: 'Succeeded' }
  ]);
  assert.deepEqual(workspaceSummary(gitResponse.toolEvidence), { root: 'Not loaded', branch: 'Not checked' });
});

test('app.js delegates rendering to the tested helpers instead of re-implementing it', () => {
  // app.js binds the UMD module once (`const intelligence = window.TomIntelligence`)
  // and only performs DOM writes around the tested view models.
  assert.ok(appJs.includes('const intelligence = window.TomIntelligence || null'), 'the module is bound once');
  assert.ok(appJs.includes('intelligence.planSteps('), 'PLAN uses the tested view model');
  assert.ok(appJs.includes('intelligence.evidenceCards('), 'EVIDENCE uses the tested view model');
  assert.ok(appJs.includes('intelligence.toolRows('), 'TOOLS uses the tested view model');
  assert.ok(appJs.includes('window.TomIntelligence.contextPanelPage('), 'page routing uses the tested view model');
  // The inline copies this replaced must be gone.
  assert.ok(!appJs.includes('content.slice(0, 1800)'), 'evidence truncation is not duplicated in app.js');
  assert.ok(!appJs.includes('"Waiting for approval"'), 'plan state mapping is not duplicated in app.js');
  assert.ok(!appJs.includes('"Status not returned"'), 'tool state mapping is not duplicated in app.js');
});

test('no project identity is hardcoded in the UI', () => {
  // Project identity comes from GET /project through renderProjectContext().
  for (const id of ['projectSelectorName', 'ctxProjectName', 'ctxHomeProject', 'ctxCommandProject',
    'ctxConfigProject', 'ctxSettingsWorkspace', 'ctxProjectRoot', 'ctxCommandRoot']) {
    assert.ok(appJs.includes(`setContextText("${id}"`), id + ' is written from the /project response');
  }
  assert.ok(appJs.includes('function renderProjectContext()'), 'project context is projected in one place');
  assert.ok(appJs.includes('project: project || ""'),
    'project identity is read from the /project response');
  assert.ok(appJs.includes('|| "Not reported"'), 'missing identity falls back to a neutral label');

  // The markup must not ship a project name in those fields.
  for (const match of indexHtml.matchAll(/id="(projectSelectorName|ctxProjectName|ctxHomeProject|ctxCommandProject|ctxConfigProject|ctxSettingsWorkspace)"[^>]*>([^<]*)</g)) {
    assert.equal(match[2], 'Not reported', match[1] + ' ships a literal: ' + match[2]);
  }
  assert.ok(!indexHtml.includes('>DROP<'), 'no literal project name in index.html');
  assert.ok(!indexHtml.includes('Local DROP'), 'no literal workspace identity in index.html');
});

