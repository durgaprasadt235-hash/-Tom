const { test } = require('node:test');
const assert = require('node:assert/strict');

const { app, providerGateway } = require('../server');

function startTestServer() {
  const server = app.listen(0, '127.0.0.1');
  return new Promise((resolve) => server.once('listening', () => resolve(server)));
}

async function postChat(server, message, surface = 'workspace') {
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, surface })
  });
  return { status: response.status, body: await response.json() };
}

test('"Who are you?" identifies as TOM without calling the model', async (t) => {
  let modelCalled = false;
  const old = providerGateway.generateChat;
  providerGateway.generateChat = async () => {
    modelCalled = true;
    return { content: 'I am Nemotron.', provider: 'nvidia-direct', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' };
  };
  t.after(() => { providerGateway.generateChat = old; });

  const server = await startTestServer();
  t.after(() => new Promise((r) => server.close(r)));

  const result = await postChat(server, 'Who are you?');
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, 'I am TOM, a personal AI assistant and engineering orchestration system.');
  assert.equal(result.body.provider, 'tom-action-gateway');
  assert.equal(modelCalled, false, 'identity question must not reach the model');
  assert.deepEqual(result.body.toolsUsed, []);
});

test('"What is your name?" identifies as TOM without calling the model', async (t) => {
  let modelCalled = false;
  const old = providerGateway.generateChat;
  providerGateway.generateChat = async () => {
    modelCalled = true;
    return { content: 'My name is Nemotron.', provider: 'nvidia-direct', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' };
  };
  t.after(() => { providerGateway.generateChat = old; });

  const server = await startTestServer();
  t.after(() => new Promise((r) => server.close(r)));

  const result = await postChat(server, 'What is your name?');
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, 'I am TOM, a personal AI assistant and engineering orchestration system.');
  assert.equal(modelCalled, false);
});

test('"Which AI model powers you?" reports configured provider and model', async (t) => {
  let modelCalled = false;
  const old = providerGateway.generateChat;
  providerGateway.generateChat = async () => {
    modelCalled = true;
    return { content: 'I am powered by Nemotron.', provider: 'nvidia-direct', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' };
  };
  t.after(() => { providerGateway.generateChat = old; });

  const server = await startTestServer();
  t.after(() => new Promise((r) => server.close(r)));

  const result = await postChat(server, 'Which AI model powers you?');
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, 'I am powered by nvidia-direct (nvidia/nemotron-3.5-lightning-30b-a3b).');
  assert.equal(result.body.provider, 'tom-action-gateway');
  assert.equal(modelCalled, false, 'model question must not reach the model');
});

test('identity question with trailing question mark still matches', async (t) => {
  let modelCalled = false;
  const old = providerGateway.generateChat;
  providerGateway.generateChat = async () => {
    modelCalled = true;
    return { content: 'Nemotron.', provider: 'nvidia-direct', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' };
  };
  t.after(() => { providerGateway.generateChat = old; });

  const server = await startTestServer();
  t.after(() => new Promise((r) => server.close(r)));

  const result = await postChat(server, 'Who are you?');
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, 'I am TOM, a personal AI assistant and engineering orchestration system.');
  assert.equal(modelCalled, false);
});

test('non-identity messages still reach the model unchanged', async (t) => {
  const old = providerGateway.generateChat;
  providerGateway.generateChat = async (messages) => {
    assert.ok(messages.some((m) => m.content.includes('read fibonacci.py')));
    return { content: 'File contents...', provider: 'nvidia-direct', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' };
  };
  t.after(() => { providerGateway.generateChat = old; });

  const server = await startTestServer();
  t.after(() => new Promise((r) => server.close(r)));

  const result = await postChat(server, 'read fibonacci.py and explain what it does');
  assert.equal(result.status, 200);
  assert.equal(result.body.provider, 'nvidia-direct');
});