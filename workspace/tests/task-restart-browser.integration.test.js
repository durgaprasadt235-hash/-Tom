// Real server/restart regression: task IDs are process-local. An ordinary new
// message that carries a stale reference must recover with a fresh
// server-owned task; approval continuations keep their exact-task binding.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const WORKSPACE = path.join(__dirname, '..');
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
function startStub() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'fresh task reply' } }] }));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/v1/chat/completions` }));
  });
}
async function startTom(port, stubUrl) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: WORKSPACE,
    env: { ...process.env, PORT: String(port), TOM_MODEL_BASE_URL: stubUrl, NVIDIA_API_KEY: 'restart-regression-key' },
    stdio: 'ignore'
  });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return child; } catch (_) {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  child.kill('SIGKILL');
  throw new Error('TOM did not start');
}
async function post(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

test('stale browser task reference recovers on a real server restart', async () => {
  const port = await freePort();
  const stub = await startStub();
  let child = await startTom(port, stub.url);
  try {
    const created = await post(`http://127.0.0.1:${port}/task`, {});
    assert.equal(created.status, 200);
    const oldTaskId = created.body.task.taskId;
    const staleLookup = await fetch(`http://127.0.0.1:${port}/task/${oldTaskId}`);
    assert.equal(staleLookup.status, 200);

    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
    child = await startTom(port, stub.url);

    const missing = await fetch(`http://127.0.0.1:${port}/task/${oldTaskId}`);
    assert.equal(missing.status, 404, 'restart discarded the old process-local task');
    // EXACT live-browser path: the un-fixed page (committed HEAD) posts the
    // ordinary message with the stale reference and no pre-validation. The
    // server must turn that into a fresh task instead of an error.
    const recovered = await post(`http://127.0.0.1:${port}/chat`, {
      taskId: oldTaskId,
      message: 'Check TOM health and connection status.'
    });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.reply, 'fresh task reply');
    assert.ok(recovered.body.task && recovered.body.task.taskId);
    assert.notEqual(recovered.body.task.taskId, oldTaskId);

    // Consequential traffic keeps its exact-task binding: an approval for a
    // stale/unknown session is still fail-closed and never mints a new task.
    const staleApproval = await post(`http://127.0.0.1:${port}/chat`, {
      taskId: oldTaskId,
      message: 'approve execution 8098ad45-eed7-4d18-b9f8-ea0ed77b2d4d'
    });
    assert.equal(staleApproval.status, 400);
    assert.equal(staleApproval.body.error, 'Unknown task session');

    // This is the browser recovery contract: create a new authoritative task,
    // then retry the ordinary message without the stale reference.
    const fresh = await post(`http://127.0.0.1:${port}/task`, {});
    assert.equal(fresh.status, 200);
    const ordinary = await post(`http://127.0.0.1:${port}/chat`, {
      taskId: fresh.body.task.taskId,
      message: 'Check TOM health and connection status.'
    });
    assert.equal(ordinary.status, 200);
    assert.equal(ordinary.body.reply, 'fresh task reply');
    assert.notEqual(ordinary.body.task.taskId, oldTaskId);
  } finally {
    child.kill('SIGTERM');
    stub.server.close();
  }
});
