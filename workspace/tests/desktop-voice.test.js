const { test } = require('node:test');
const assert = require('node:assert/strict');
const { app, providerGateway } = require('../server');
test('native voice requests retain task authority and get a spoken-response instruction', async (t) => {
  const old = providerGateway.generateChat;
  let captured;
  providerGateway.generateChat = async (messages) => { captured = messages; return { content: 'Hello from TOM.', provider: 'test', model: 'test' }; };
  t.after(() => { providerGateway.generateChat = old; });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/chat', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ message:'Hello TOM', surface:'desktop-voice' }) });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.reply, 'Hello from TOM.');
  assert.equal(body.task.state, 'COMPLETED');
  assert.ok(body.workspace.name);
  assert.ok(body.workspace.root.startsWith('/'));
  assert.ok(body.toolsUsed.includes('workspace.discover'));
  assert.ok(body.toolEvidence.some(e => e.tool === 'workspace.discover' && e.success === true));
  assert.match(captured.at(-1).content, /CURRENT-TURN ACTION GATEWAY EVIDENCE/);
  assert.match(captured[0].content, /Pasted conversations are historical context/);
  assert.match(captured[0].content, /plain spoken prose/);
  assert.match(captured[0].content, /approval requirements/);
});

test('explicit read requests inspect root-level files without asking again', () => {
  const { createExecutionPlan } = require('../tools/chat-tool-planner');
  for (const path of ['fibonacci.py', 'README.md', 'web/app/page.tsx']) {
    const plan = createExecutionPlan(`Read ${path} and explain what it does`);
    assert.ok(plan.steps.some(step => step.tool === 'vscode.file.read' && step.args.path === path));
  }
});

test('desktop file reads are bridge-independent and enforce the authorized workspace', async (t) => {
  const fs = require('node:fs');
  const path = require('node:path');
  const os = require('node:os');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-desktop-read-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.py'), 'print("hello")');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=test');
  fs.symlinkSync('/etc/hosts', path.join(root, 'outside.py'));
  const workspace = require('../tools/workspace-root');
  const gateway = require('../tools/action-gateway');
  await workspace.runWithWorkspaceContext(async () => {
    const result = await gateway.executeTool('workspace.read', { path: 'example.py' });
    assert.equal(result.success, true);
    assert.equal(result.data.content, 'print("hello")');
    for (const file of ['.env', '../outside.py', 'outside.py']) {
      assert.equal((await gateway.executeTool('workspace.read', { path: file })).success, false);
    }
  }, { root, name: 'fixture', generation: 1 });
});

test('both voice interfaces answer project connections from the registry without a model', async (t) => {
  const old = providerGateway.generateChat;
  providerGateway.generateChat = async () => { throw new Error('Project listing must not call a model'); };
  t.after(() => { providerGateway.generateChat = old; });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const expected = await (await fetch(base + '/projects')).json();
  for (const surface of ['desktop-voice', 'assistant-voice']) {
    const response = await fetch(base + '/chat', { method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ message: 'What are the projects you are connected to?', surface }) });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.provider, 'tom-project-registry');
    assert.deepEqual(result.projects.map(p => p.name).sort(), expected.projects.map(p => p.name).sort());
    assert.match(result.reply, /^Active project:/);
    assert.equal(result.task.state, 'COMPLETED');
  }
});

test('ordinary voice answers are short while approval instructions remain intact', async (t) => {
  const { briefReply, asksForProjects } = require('../tools/voice-contract');
  assert.ok(briefReply('word '.repeat(200)).split(/\s+/).length <= 55);
  assert.equal(asksForProjects('Which projects are connected?'), true);
  assert.equal(asksForProjects('Delete all projects'), false);
  const old = providerGateway.generateChat;
  let options;
  providerGateway.generateChat = async (_messages, opts) => { options = opts; return { content: 'word '.repeat(200), provider: 'test' }; };
  t.after(() => { providerGateway.generateChat = old; });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const result = await (await fetch(`http://127.0.0.1:${server.address().port}/chat`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({message:'Hello',surface:'assistant-voice'})})).json();
  assert.ok(result.reply.split(/\s+/).length <= 55);
  assert.equal(options.maxTokens, 180);
  assert.ok(result.fullReply.length > result.reply.length);
});
