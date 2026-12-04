// Command workbench visual contract (Command page only).
//
// Locks in the IDE-shaped layout: Explorer | Task Intelligence (left),
// Editor over Terminal (centre), TOM chat (right), four resize boundaries,
// and a single Task Intelligence instance. Layout/markup only: no backend
// route, planner, gateway or discovery behaviour is asserted here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const styles = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');

const commandStart = indexHtml.indexOf('<section id="command" class="page">');
const commandEnd = indexHtml.indexOf('<section id="work" class="page">');
const command = indexHtml.slice(commandStart, commandEnd);

test('the workbench is a three-column grid with four resize boundaries', () => {
  assert.ok(command.includes('class="command-workbench"'), 'workbench root exists');
  assert.equal((command.match(/class="command-column /g) || []).length, 3, 'three columns');
  // left | splitter | centre | splitter | chat
  assert.equal((command.match(/class="command-splitter command-splitter-vertical"/g) || []).length, 2,
    'two horizontal resize boundaries (explorer/centre, centre/chat)');
  assert.equal((command.match(/class="command-splitter command-splitter-horizontal"/g) || []).length, 2,
    'two vertical resize boundaries (explorer/intel, editor/terminal)');
  // fr-based proportions: left ~21%, centre ~50%, chat ~29%.
  assert.match(styles, /\.command-workbench \{[^}]*grid-template-columns:[^}]*21fr[^}]*7px[^}]*50fr[^}]*7px[^}]*29fr/,
    'columns are fr-based at the target proportions');
});

test('the page fills the viewport width and height right of the sidebar', () => {
  // The side Task Intelligence panel used to reserve a gutter via .app; on the
  // Command page that reservation must be released or the workbench stops short.
  assert.match(styles, /body\.command-page \.app \{[^}]*margin-right: 0[^}]*padding: 0/,
    'the reserved panel gutter and page padding are released on the Command page');
  assert.match(styles, /body\.command-page \.app \{[^}]*display: flex[^}]*flex-direction: column/,
    'the app shell becomes a column so the page fills the remaining height');
  assert.match(styles, /#command \{[^}]*flex: 1 1 auto[^}]*height: calc\(100dvh - 54px\)/,
    'the page takes exactly the height the topbar leaves');
  assert.match(styles, /\.command-workbench \{[^}]*width: 100%[^}]*overflow: hidden/,
    'the workbench fills its area instead of overflowing the page');
  // No dashboard-style width cap applies to the Command page.
  assert.ok(!styles.includes('.home-dashboard { max-width'), 'no dashboard max-width reaches the workbench');
});

// Reads one rule block, selector through its closing brace. These selectors
// carry no pseudo-classes, so the first brace after the selector opens the
// block itself and no block can be matched past its own end.
function cssBlock(selector) {
  const start = styles.indexOf(selector + ' {');
  assert.ok(start !== -1, 'rule exists: ' + selector);
  const end = styles.indexOf('}', start);
  return styles.slice(start, end + 1);
}

test('the viewport chain keeps one internal scroll owner and nothing escapes it', () => {
  // Root cause of the clipped Task Intelligence panel: .page.active below
  // sets display:block, which does not participate in the app shell's flex
  // sizing, so the page stopped shrinking and content overflowed the
  // viewport with no scroll owner anywhere. Only the active Command page
  // may establish that flex context; an unconditional ID rule exposes it
  // below Home even after navigation removes its active class.
  assert.match(styles, /\.page\.active \{\s*display: block;\s*\}/,
    'the base .page.active rule the Command page has to override is still present');
  const command = cssBlock('#command');
  assert.doesNotMatch(command, /display:/, 'inactive Command inherits the page visibility rule');
  assert.match(cssBlock('#command.active'), /display: flex/, 'only active Command establishes the flex context');
  assert.match(command, /min-height: 0/, '#command can shrink below its content height');
  assert.match(command, /max-height: calc\(100dvh - 54px\)/, '#command is capped at the viewport height');
  assert.match(command, /overflow: hidden/, 'the page never becomes the scroll owner');
  // Every link from the page down to the panels must be shrinkable, or a
  // min-content floor silently reintroduces the page-level overflow.
  const workbench = cssBlock('.command-workbench');
  assert.match(workbench, /min-height: 0/, 'workbench is shrinkable');
  assert.match(workbench, /grid-template-rows: minmax\(0, 1fr\)/,
    'the grid row may not grow to min-content');
  assert.match(workbench, /overflow: hidden/, 'the workbench never becomes the scroll owner');
  const column = cssBlock('.command-column');
  assert.match(column, /min-height: 0/, 'columns are shrinkable');
  assert.match(column, /overflow: hidden/, 'columns never become the scroll owner');
  const panel = cssBlock('.command-panel');
  assert.match(panel, /min-height: 0/, 'panels are shrinkable');
  assert.match(panel, /overflow: hidden/, 'panels never become the scroll owner');
  // Task Intelligence owns the left column's scroll; the Explorer above it is
  // height-capped so it can never take the space the scroll owner needs.
  const intelligence = cssBlock('.command-task-intelligence');
  assert.match(intelligence, /min-height: 0/, 'Task Intelligence is the shrinkable scroll owner');
  const explorer = cssBlock('.command-explorer');
  assert.match(explorer, /flex: 0 0 var\(--command-explorer-height, 45%\)/,
    'the Explorer keeps a bounded default share while remaining resizable');
  const groups = cssBlock('.command-task-groups');
  assert.match(groups, /overflow-y: auto/, 'the task groups scroll inside their panel');
  assert.match(groups, /min-height: 0/, 'the task groups can be shorter than their content');
  assert.match(groups, /padding:[^;]*var\(--command-space-4\)/,
    'the last section keeps bottom padding so it is not flush against the panel edge');
  // One scroll owner: nothing on the page scrolls as a whole.
  const app = cssBlock('body.command-page .app');
  assert.match(app, /overflow: hidden/, 'the app shell clips instead of scrolling');
});


test('Explorer, editor, terminal and chat regions render the reference headings', () => {
  for (const regionClass of ['command-explorer', 'command-editor', 'command-terminal', 'command-task-intelligence']) {
    assert.ok(command.includes(regionClass), regionClass + ' region exists');
  }
  // The editor identifies itself by its tab strip (reference design), the rest
  // carry panel headings.
  assert.ok(command.includes('aria-label="Editor"'), 'editor region is labelled');
  for (const heading of ['Explorer', 'Terminal', 'Task Intelligence']) {
    assert.ok(command.includes('>' + heading + '<'), heading + ' heading exists');
  }
  for (const copy of ['No project open', 'Open a project folder to view files and start working.',
    'Open Project', 'sample.js',
    'Open a project to use the terminal',
    'The terminal will run in the selected project workspace.']) {
    assert.ok(command.includes(copy), 'missing empty-state copy: ' + copy);
  }
  for (const tab of ['terminal', 'output', 'logs']) {
    assert.ok(command.includes('data-terminal-tab="' + tab + '"'), 'terminal tab: ' + tab);
  }
  assert.match(command, /<svg class="command-empty-icon"/, 'empty states use line icons rather than emoji glyphs');
  assert.match(command, /<svg class="command-tab-icon"/, 'editor tab uses the shared line-icon style');
  assert.ok(command.includes('id="commandEditor"'), 'Monaco host stays inside the existing editor panel');
});

test('Monaco initializes lazily with an editable JavaScript sample and disposes on page hide', () => {
  assert.match(appJs, /if \(target === "command"\) initializeCommandEditor\(\)/,
    'Monaco initializes when Command becomes active');
  assert.match(appJs, /loader\.src = "\/monaco\/vs\/loader\.js"/,
    'the installed Monaco AMD loader is used');
  assert.match(appJs, /automaticLayout: true/);
  assert.match(appJs, /lineNumbers: "on"/);
  assert.match(appJs, /minimap: \{ enabled: true \}/);
  assert.match(appJs, /theme: "vs-dark"/);
  assert.match(appJs, /createModel\([\s\S]*?"javascript"\s*\)/,
    'an in-memory JavaScript model supplies syntax highlighting');
  assert.match(appJs, /commandEditor\?\.dispose\(\)/);
  assert.match(appJs, /commandEditorModel\?\.dispose\(\)/);
});

test('registered Explorer files open as one authorized Monaco document', () => {
  assert.ok(indexHtml.includes('id="projectSelector"'), 'registered projects can be selected');
  assert.ok(appJs.includes('fetch("/projects")'), 'the selector uses the project registry');
  assert.ok(appJs.includes('"/activate"'), 'selection activates by registered project ID');
  assert.ok(appJs.includes('fetch("/project")'), 'root entries come from the active project');
  assert.ok(appJs.includes('tool: "workspace.list"'), 'folder children use the governed list tool');
  assert.ok(appJs.includes('"/file?path=" + encodeURIComponent(relativePath)'),
    'file contents use the existing authorized read endpoint');
  assert.ok(appJs.includes('function commandLanguageForPath'), 'file extensions select Monaco languages');
  assert.ok(appJs.includes('function replaceCommandEditorModel'), 'opening a second file replaces the model');
  assert.ok(appJs.includes('previousModel.dispose()'), 'the replaced model is disposed');
  assert.ok(appJs.includes('commandEditorStatus'), 'file-read errors are shown in the editor');
});

test('Chat history drawer restores local conversations without changing persistence', () => {
  assert.match(indexHtml, /id="tomHistory"[^>]*hidden/, 'history drawer starts closed');
  assert.ok(indexHtml.includes('id="tomHistoryToggle"'), 'existing history control is retained');
  assert.ok(indexHtml.includes('id="tomHistoryClose"'), 'drawer close control is retained');
  assert.ok(appJs.includes('localStorage.getItem("tomConversations")'), 'existing browser persistence remains authoritative');
  assert.ok(appJs.includes('function renderHistory()'), 'history entries render from stored conversations');
  assert.ok(appJs.includes('document.createElement("button")'), 'history entries are keyboard-selectable buttons');
  assert.ok(appJs.includes('item.addEventListener("click", () => loadConversation(conv))'), 'selection restores existing messages');
  assert.ok(appJs.includes('setHistoryVisible(false)'), 'selection and New Chat can close the drawer');
  assert.ok(appJs.includes('historyPanel.setAttribute("aria-hidden"'), 'drawer visibility is announced');
  assert.match(styles, /\.tom-history \{[^}]*position: absolute[^}]*overflow: hidden/s);
});

test('Chat composer keeps send/stop behavior and supports keyboard entry with autosizing', () => {
  assert.match(indexHtml, /id="tomSendButton"[^>]*type="submit"[^>]*>[\s\S]*?Send/,
    'the existing send control has a clear label');
  assert.ok(indexHtml.includes('id="tomAttachButton"'), 'attachment control is retained');
  assert.ok(indexHtml.includes('aria-label="Add code context"'), 'code-context control is retained');
  assert.ok(appJs.includes('postTaskControl("stop")'), 'Stop uses existing cancellation behavior');
  assert.ok(appJs.includes('taskPollTimer = window.setInterval'), 'task state is polled while /chat is pending');
  assert.ok(appJs.includes('fetch(`/task/${encodeURIComponent(taskId)}`)'), 'polling uses the existing task state API');
  assert.ok(appJs.includes('event.key === "Enter" && !event.isComposing'), 'Enter sends without interrupting IME');
  assert.ok(appJs.includes('if (event.shiftKey)'), 'Shift+Enter inserts a newline');
  assert.ok(appJs.includes('function resizeComposerInput()'), 'textarea autosizing is wired');
  assert.ok(appJs.includes('inputField.addEventListener("input"'), 'input changes resize and update Send');
  assert.match(styles, /\.command-chat \.composer-box \{[^}]*flex-direction: column/s);
  assert.match(styles, /\.command-chat \.tom-composer textarea \{[^}]*resize: none/s);
});

test('Explorer menu owns project information and actions while the tree fills the panel', () => {
  assert.ok(command.includes('id="commandExplorerMenuButton"'), 'three-dot menu is enabled');
  assert.ok(command.includes('id="commandExplorerMenu"'), 'Explorer menu exists');
  for (const id of ['commandExplorerCurrentProject', 'commandExplorerWorkspaceInfo']) {
    assert.ok(command.includes('id="' + id + '"'), 'project information is in the menu: ' + id);
  }
  for (const action of ['open', 'switch', 'refresh']) {
    assert.ok(command.includes('data-explorer-action="' + action + '"'), 'menu action: ' + action);
  }
  assert.ok(!command.includes('command-explorer-meta'), 'no project information card remains under the tree');
  assert.ok(appJs.includes('function openProjectSelector'), 'Switch Project reuses the project selector');
  assert.ok(appJs.includes('activateRegisteredProject(activeRegisteredProjectId)'), 'Open Project reuses activation');
  assert.ok(appJs.includes('refreshCommandExplorerFromBackend()'), 'Refresh Explorer reuses tree hydration');
});

test('Command Chat actions menu is bounded by the Chat panel', () => {
  const menuRule = styles.slice(styles.lastIndexOf('.command-chat .quick-actions-menu {'));
  assert.match(styles, /\.command-chat \.tom-quick-actions \{ position: static/,
    'the menu uses the positioned Chat panel as its containing block');
  assert.match(menuRule, /left: auto/);
  assert.match(menuRule, /right: 8px/);
  assert.match(menuRule, /width: min\(320px, calc\(100% - 16px\)\)/);
  assert.match(menuRule, /max-height: min\(70vh, calc\(100% - 60px\)\)/);
  assert.match(menuRule, /overflow-x: hidden/);
});

test('the four Command splitters are keyboard and pointer resizable with persisted dimensions', () => {
  assert.ok(appJs.includes('tomCommandWorkbenchLayout'), 'layout dimensions have a dedicated persistence key');
  assert.ok(appJs.includes('setPointerCapture(event.pointerId)'), 'pointer drag capture is used');
  assert.ok(appJs.includes('pointermove'), 'pointer movement updates track sizes');
  assert.ok(appJs.includes('event.key === "ArrowLeft"'), 'vertical splitters support keyboard resize');
  assert.ok(appJs.includes('event.key === "ArrowUp"'), 'horizontal splitters support keyboard resize');
  assert.ok(appJs.includes('commandLayout.explorer = desired / available * 100'), 'Explorer height is persisted');
  assert.ok(appJs.includes('commandLayout.editor = desired / available * 100'), 'Editor height is persisted');
  for (const splitterName of ['Resize Explorer and Editor', 'Resize Editor and Chat',
    'Resize Explorer and Task Intelligence', 'Resize Editor and Terminal']) {
    assert.ok(command.includes('aria-label="' + splitterName + '" tabindex="0"'), splitterName + ' is keyboard focusable');
  }
});

test('narrow Chat headers stack the provider label and retain every action', () => {
  assert.match(styles, /\.command-chat \{[^}]*container: command-chat \/ inline-size/);
  assert.match(styles, /@container command-chat \(max-width: 420px\)/);
  assert.match(styles, /grid-template-columns: minmax\(0, 1fr\) auto/);
  assert.match(styles, /\.command-chat \.command-chat-provider \{[\s\S]*?text-overflow: ellipsis/);
  for (const id of ['tomHistoryToggle', 'quickActionsToggle', 'tomNewChat']) {
    assert.ok(command.includes('id="' + id + '"'), 'Chat action is retained: ' + id);
  }
});

test('Task Intelligence project context follows confirmed Explorer payloads', () => {
  const apply = appJs.slice(appJs.indexOf('function applyProjectPayload'), appJs.indexOf('function resetCommandExplorer'));
  const reset = appJs.slice(appJs.indexOf('function resetCommandExplorer'), appJs.indexOf('function renderCommandExplorer'));
  const activate = appJs.slice(appJs.indexOf('async function activateRegisteredProject'), appJs.indexOf('if (projectSelector)'));
  assert.ok(apply.includes('setContextText("ctxCommandProject", name || "Not reported")'));
  assert.ok(apply.includes('setContextText("ctxCommandRoot", root || "Not loaded")'));
  assert.ok(reset.includes('setContextText("ctxCommandProject", "Not reported")'));
  assert.ok(reset.includes('setContextText("ctxCommandRoot", "Not loaded")'));
  assert.ok(activate.includes('currentProjectInfo?.name || "Not reported"'),
    'failed activation restores the previous confirmed project label');
  assert.ok(activate.includes('currentProjectInfo?.root || "Not loaded"'),
    'failed activation restores the previous confirmed workspace root');
});

test('Task Intelligence exists exactly once and keeps its sections', () => {
  assert.equal((indexHtml.match(/id="planPanel"/g) || []).length, 1, 'one PLAN panel');
  for (const id of ['ctxCommandTask', 'ctxCommandProject', 'ctxCommandProvider',
    'ctxCommandRoot', 'ctxCommandGitBranch']) {
    assert.equal((indexHtml.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id + ' appears once');
  }
  assert.ok(command.includes('id="planPanel"'), 'PLAN lives in the workbench');
  assert.ok(!indexHtml.includes('data-context-page="command"'), 'no second Task Intelligence in the side panel');
  for (const group of ['Task', 'Workspace', 'Connections', 'Runtime', 'Recent activity']) {
    assert.ok(command.includes('<h2>' + group + '</h2>'), 'Task Intelligence section: ' + group);
  }
  for (const tab of ['plan', 'evidence', 'tools']) {
    assert.ok(command.includes('data-tab="' + tab + '"'), 'Task Intelligence tab: ' + tab);
  }
  assert.ok(command.includes('id="ctxCommandTask">No active task<'), 'neutral task state');
  assert.ok(command.includes('id="ctxCommandProject">Not reported<'), 'no hardcoded project');
  assert.ok(command.includes('id="ctxCommandRoot">Not loaded<'), 'neutral root state');
  assert.ok(command.includes('id="ctxCommandGitBranch">Not checked<'), 'neutral branch state');
});
test('TOM chat owns the whole right column and keeps the working chat surface', () => {
  assert.ok(command.includes('command-column-chat'), 'chat column exists');
  for (const id of ['tomMessages', 'tomComposer', 'tomInput', 'tomSendButton', 'tomHistory', 'tomNewChat']) {
    assert.equal((command.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id + ' appears once');
  }
  assert.ok(command.includes('class="tom-chat-shell"'), 'existing chat shell reused');
  assert.ok(command.includes('class="command-column command-column-chat tom-work-surface"'),
    'chat column keeps the work-surface class its styles depend on');
  assert.ok(command.includes('id="commandChatProvider"'), 'provider shown in the chat header');
  assert.ok(command.includes('id="commandChatWelcomeProvider"'), 'provider shown in the welcome block');
  assert.ok(command.includes('How can I help you today?'), 'welcome prompt');
  for (const action of ['Explain this code', 'Debug issue', 'Run a command', 'Plan a task']) {
    assert.ok(command.includes('>' + action + '<'), 'quick action: ' + action);
  }
  for (const id of ['tomAttachButton', 'tomVoiceButton', 'tomTaskControls']) {
    assert.ok(command.includes('id="' + id + '"'), 'composer control retained: ' + id);
  }
});

test('no project is assumed to be connected anywhere on the Command page', () => {
  assert.ok(!command.includes('Drop'), 'the Command page never names a project');
  assert.ok(indexHtml.includes('id="projectSelector"'), 'registered project selector exists');
  assert.ok(indexHtml.includes('No registered project selected'), 'project selector ships the empty state');
  const disabledControls = (command.match(/class="command-icon-control"[^>]*disabled/g) || []).length +
    (command.match(/class="command-primary-action"[^>]*disabled/g) || []).length;
  assert.ok(disabledControls >= 8, 'project-dependent controls are disabled, got ' + disabledControls);
});

test('the side Task Intelligence panel yields the right column to TOM on this page', () => {
  assert.ok(appJs.includes('document.body.classList.toggle("command-page", target === "command")'),
    'existing command-page hook is preserved');
  assert.match(styles, /body\.command-page \.tom-panel[^{]*\{[^}]*display:\s*none/,
    'the side panel is hidden on the Command page');
  for (const page of ['home', 'workspace', 'topology', 'runtime', 'settings']) {
    assert.ok(indexHtml.includes('data-context-page="' + page + '"'), 'context page retained: ' + page);
  }
});

test('every command-* class in the markup has a rule, and no rule is unused', () => {
  const used = new Set();
  for (const m of command.matchAll(/class="([^"]*)"/g)) {
    for (const name of m[1].split(/\s+/)) {
      if (name.startsWith('command-')) used.add(name);
    }
  }
  const block = styles.slice(styles.indexOf('COMMAND WORKBENCH (Command page only)'));
  for (const name of used) assert.ok(block.includes('.' + name), 'no CSS rule for .' + name);
  // E1.2: Explorer rows (row/glyph/name) are created in app.js at runtime
  // and never appear in the static markup, so classes assigned there also
  // count as used.
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const runtime = new Set(
    [...appJs.matchAll(/className = "([^"]+)"/g)]
      .flatMap((m) => m[1].split(/\s+/))
      .filter((name) => name.startsWith('command-'))
  );
  ['command-resizing', 'is-resizing-columns', 'is-resizing-rows'].forEach((name) => runtime.add(name));
  for (const name of runtime) assert.ok(block.includes('.' + name), 'no CSS rule for .' + name);
  const defined = new Set([...block.matchAll(/((?:command-[a-z-]+)+)/g)].map((m) => m[1]));
  defined.delete('command-page'); // body.command-page is the existing app.js hook
  // --command-space-* are custom properties (var() usage), not classes.
  defined.delete('command-space-');
  for (const variable of ['command-left-fr', 'command-center-fr', 'command-chat-fr',
    'command-explorer-height', 'command-editor-height']) defined.delete(variable);
  for (const name of defined) assert.ok(used.has(name) || runtime.has(name), 'unused CSS rule: .' + name);
});

test('layout is sized for later resizing without JS', () => {
  // Desktop-first: three columns must survive a normal desktop viewport, so the
  // stacking fallback must sit at a genuinely small width.
  assert.ok(!styles.includes('@media (max-width: 1180px)'), 'no tablet stacking at desktop widths');
  assert.ok(styles.includes('@media (max-width: 680px)'), 'single-column fallback is limited to small screens');
  // Subtle 1px boundaries with a wider invisible hit area.
  assert.match(styles, /\.command-splitter-vertical::after \{ width: 1px; \}/, 'vertical rules are 1px');
  assert.match(styles, /\.command-splitter-horizontal::after \{ height: 1px; \}/, 'horizontal rules are 1px');
  assert.match(styles, /\.command-splitter \{[^}]*flex: 0 0 7px/, 'hit area is wider than the rule');
  // Panels may shrink but never collapse.
  assert.match(styles, /\.command-panel \{[^}]*min-width: 0/, 'panels can shrink');
  assert.match(styles, /\.command-column \{[^}]*min-height: 0/, 'columns can shrink');
  for (const minimum of ['minmax(170px', 'minmax(300px', 'minmax(260px']) {
    assert.ok(styles.includes(minimum), 'missing column minimum: ' + minimum);
  }
  // Column heights follow the target split. The Explorer and terminal are
  // content-sized with a cap rather than given a percentage flex-basis: a
  // percentage basis resolves against the column, and the panel's min-height
  // floor would then refuse to shrink inside the viewport, pushing the
  // regions below it out of view with no scroll owner.
  assert.ok(styles.includes('.command-explorer { flex: 0 0 var(--command-explorer-height, 45%)'), 'Explorer keeps its default height while remaining resizable');
  assert.ok(styles.includes('.command-editor { flex: 0 0 var(--command-editor-height, 64%)'), 'Editor keeps its default height while remaining resizable');
  assert.ok(styles.includes('.command-terminal { flex: 1 1 auto'), 'terminal takes what the editor leaves');
});

test('the composer is a full-width chat composer pinned to the bottom', () => {
  assert.match(styles, /\.command-chat \.tom-composer \{[^}]*flex: 0 0 auto[^}]*max-width: none/,
    'composer is not width-capped or centred like a dashboard card');
  assert.match(styles, /\.command-chat \.composer-box textarea,[^}]*min-height: 58px/,
    'composer textarea is a usable multi-line area');
  assert.ok(command.includes('placeholder="Type a message..."'), 'composer placeholder matches the reference');
  // Bottom action row: attach (existing), code/context and image (visual), send.
  assert.ok(command.includes('id="tomAttachButton"'), 'attachment control retained');
  assert.ok(command.includes('aria-label="Add code context"'), 'code/context control present');
  assert.ok(command.includes('aria-label="Add image"'), 'image control present');
  assert.ok(command.includes('id="tomSendButton"'), 'send retained');
});

test('quick actions are a two-column grid and the welcome state is centred', () => {
  assert.match(styles, /\.command-quick-actions \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/,
    'quick actions render as a two-column grid');
  assert.match(styles, /\.command-chat-welcome \{[^}]*align-items: center[^}]*justify-content: center/,
    'welcome state is centred in the conversation area');
});

test('Command uses readable IDE sizing and provider identity is not a placeholder', () => {
  for (const [token, value] of [['1', '4px'], ['2', '8px'], ['3', '12px'], ['4', '16px'], ['5', '20px'], ['6', '24px']]) {
    assert.ok(styles.includes(`--command-space-${token}: ${value}`), `Command spacing token ${token} is ${value}`);
  }
  assert.match(styles, /\.command-panel-header \{[^}]*height: 44px[^}]*flex: 0 0 44px/,
    'workbench panel headers use IDE scale');
  assert.match(styles, /\.command-panel-title \{[^}]*font-size: 14px/,
    'panel titles are readable');
  assert.match(styles, /\.command-task-intelligence \.intelligence-tab \{[^}]*height: 40px[^}]*font-size: 13px/,
    'all intelligence tabs are readable and visible');
  assert.match(styles, /\.command-task-groups \{[^}]*overflow-y: auto/,
    'task context scrolls instead of shrinking');
  assert.ok(styles.includes('padding: var(--command-space-3) var(--command-space-3) var(--command-space-4)'),
    'panel padding uses the shared spacing scale');
  assert.match(styles, /\.command-chat \.tom-messages \{[^}]*overflow-y: auto/,
    'chat history scrolls internally');
  assert.ok(indexHtml.includes('Provider not configured'), 'header has a truthful empty provider state');
  assert.ok(indexHtml.includes('id="commandChatWelcomeProvider" hidden'), 'welcome attribution stays hidden until configured');
  assert.ok(appJs.includes('providerLabels[providerId]'), 'provider IDs are projected to display labels');
  assert.ok(appJs.includes('welcomeProvider.hidden = !providerLabel'), 'missing provider never displays a placeholder attribution');
});

test('the Command page adds no backend behaviour', () => {
  assert.ok(appJs.includes('document.querySelectorAll("[data-chat-prefill]")'), 'quick-action prefill wired');
  assert.ok(appJs.includes('document.querySelectorAll("[data-terminal-tab]")'), 'terminal tab state wired');
  assert.ok(appJs.includes('setContextText("commandChatProvider"'), 'provider projected from /health');
  const workbenchFetches = command.match(/fetch\(/g) || [];
  assert.equal(workbenchFetches.length, 0, 'the Command markup issues no requests');
});
