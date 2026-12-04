const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CodexAdapter = require('../providers/codex-adapter');
const patchValidator = require('../tools/patch-validator');

const MESSAGES = [{ role: 'user', content: 'hello codex' }];
const SCHEMA_FILE = path.join(__dirname, '..', 'providers', 'schemas', 'patch-proposal.schema.json');

function makeRoot() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-codex-test-')));
}

// Fake codex binaries are real executables so the tests exercise the adapter's
// actual spawn/argv/stdin/SIGTERM contract without invoking a model.
function writeBin(root, source, name = 'codex') {
  const file = path.join(root, name);
  fs.writeFileSync(file, '#!/usr/bin/env node\n' + source, { mode: 0o755 });
  return file;
}

async function waitFor(predicate, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('condition not met within ' + timeoutMs + 'ms');
}

// Echoes its invocation (argv, cwd, stdin prompt) as the agent_message text.
const ECHO_SOURCE = [
  "const chunks = [];",
  "process.stdin.on('data', (chunk) => chunks.push(chunk));",
  "process.stdin.on('end', () => {",
  "  const payload = JSON.stringify({",
  "    argv: process.argv.slice(2),",
  "    cwd: process.cwd(),",
  "    prompt: Buffer.concat(chunks).toString('utf8')",
  "  });",
  "  process.stdout.write(JSON.stringify({ type: 'thread.started', thread_id: 'thread-fake-1' }) + '\\n');",
  "  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: payload } }) + '\\n');",
  "  process.exit(0);",
  "});",
  "process.stdin.resume();"
].join('\n');

// Records argv/cwd/prompt to a file, then emits a fixed agent_message body.
function patchBin(root, outputJson) {
  const argvFile = path.join(root, 'patch-argv.json');
  const source = [
    "const fs = require('node:fs');",
    "const chunks = [];",
    "process.stdin.on('data', (chunk) => chunks.push(chunk));",
    "process.stdin.on('end', () => {",
    `  fs.writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), prompt: Buffer.concat(chunks).toString('utf8') }));`,
    `  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: ${JSON.stringify(outputJson)} } }) + '\\n');`,
    "  process.exit(0);",
    "});",
    "process.stdin.resume();"
  ].join('\n');
  return { argvFile, bin: writeBin(root, source) };
}

test('codex exec runs read-only sandboxed with contained cwd and stdin prompt', async () => {
  const root = makeRoot();
  const bin = writeBin(root, ECHO_SOURCE);
  const adapter = new CodexAdapter({ bin, root });

  const result = await adapter.generateChat([
    { role: 'system', content: 'TOM system rules' },
    { role: 'user', content: 'hello codex' }
  ], { model: 'gpt-5-codex' });

  assert.equal(result.provider, 'codex-cli');
  assert.equal(result.threadId, 'thread-fake-1');
  assert.equal(adapter.lastThreadId, 'thread-fake-1');

  const payload = JSON.parse(result.content);
  const argv = payload.argv;
  assert.deepEqual(argv.slice(0, 4), ['exec', '--sandbox', 'read-only', '--json']);
  assert.ok(argv.includes('--cd'));
  assert.equal(argv[argv.indexOf('--cd') + 1], root);
  assert.equal(payload.cwd, root);
  assert.ok(argv.includes('--output-last-message'));
  assert.equal(argv[argv.indexOf('--model') + 1], 'gpt-5-codex');
  assert.equal(argv[argv.length - 1], '-');
  // The prompt travels on stdin, never on argv where peers could observe it.
  assert.equal(argv.some((arg) => arg.includes('hello codex')), false);
  assert.ok(payload.prompt.includes('SYSTEM:\nTOM system rules'));
  assert.ok(payload.prompt.includes('USER:\nhello codex'));
});

test('cwd escapes fail closed before any process spawns', async () => {
  const root = makeRoot();
  const marker = path.join(root, 'spawned.marker');
  const bin = writeBin(root, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'spawned');\n`);
  const adapter = new CodexAdapter({ bin, root });

  await assert.rejects(
    () => adapter.generateChat(MESSAGES, { cwd: '../escape' }),
    /project-relative without traversal/
  );
  await assert.rejects(
    () => adapter.generateChat(MESSAGES, { cwd: path.join(os.tmpdir()) }),
    /project-relative without traversal/
  );
  await assert.rejects(
    () => adapter.generateChat(MESSAGES, { cwd: 'missing-dir' }),
    /ENOENT|no such file/i
  );
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-outside-')));
  fs.symlinkSync(outside, path.join(root, 'linked'));
  await assert.rejects(
    () => adapter.generateChat(MESSAGES, { cwd: 'linked' }),
    /symlink outside authorized project/
  );

  assert.equal(fs.existsSync(marker), false);
});

test('thread resume uses exec resume with read-only config and no cd flag', async () => {
  const root = makeRoot();
  const bin = writeBin(root, ECHO_SOURCE);
  const adapter = new CodexAdapter({ bin, root });

  const result = await adapter.generateChat(MESSAGES, { threadId: 'thread-abc' });
  const payload = JSON.parse(result.content);
  assert.deepEqual(payload.argv.slice(0, 3), ['exec', 'resume', 'thread-abc']);
  assert.ok(payload.argv.includes('--json'));
  assert.ok(payload.argv.includes('--config'));
  assert.equal(payload.argv[payload.argv.indexOf('--config') + 1], 'sandbox_mode="read-only"');
  // `resume` has no --sandbox/--cd flags; containment comes from spawn cwd.
  assert.equal(payload.argv.includes('--sandbox'), false);
  assert.equal(payload.argv.includes('--cd'), false);
  assert.equal(payload.cwd, root);
  assert.equal(result.threadId, 'thread-abc');
});

test('patch proposals pass --output-schema and stay consumable by patch-validator', async () => {
  const root = makeRoot();
  const patchJson = JSON.stringify({ edits: [{ oldText: 'const a = 1;', newText: 'const a = 2;' }] });
  const { argvFile, bin } = patchBin(root, patchJson);
  const adapter = new CodexAdapter({ bin, root });

  const result = await adapter.generatePatchProposal([
    { role: 'system', content: 'You propose a MINIMAL edit.' },
    { role: 'user', content: 'Fix the a constant' }
  ]);

  const edits = patchValidator.parseModelEdits(result.content);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].oldText, 'const a = 1;');
  assert.equal(edits[0].newText, 'const a = 2;');

  const invocation = JSON.parse(fs.readFileSync(argvFile, 'utf8'));
  assert.ok(invocation.argv.includes('--output-schema'));
  assert.equal(invocation.argv[invocation.argv.indexOf('--output-schema') + 1], SCHEMA_FILE);
  assert.ok(invocation.prompt.includes('Fix the a constant'));
});

test('invalid patch proposals fail closed inside the adapter', async () => {
  const root = makeRoot();

  // Prose instead of JSON.
  const prose = patchBin(root, 'Sure! Here is the patch you asked for.');
  const proseAdapter = new CodexAdapter({ bin: prose.bin, root });
  await assert.rejects(() => proseAdapter.generatePatchProposal(MESSAGES), /not valid JSON/);

  // Empty edits violates minItems from the schema.
  const empty = patchBin(root, JSON.stringify({ edits: [] }));
  const emptyAdapter = new CodexAdapter({ bin: empty.bin, root });
  await assert.rejects(() => emptyAdapter.generatePatchProposal(MESSAGES), /minimum is 1/);

  // Unexpected top-level key violates additionalProperties.
  const extra = patchBin(root, JSON.stringify({ edits: [{ oldText: 'a', newText: 'b' }], comment: 'x' }));
  const extraAdapter = new CodexAdapter({ bin: extra.bin, root });
  await assert.rejects(() => extraAdapter.generatePatchProposal(MESSAGES), /unexpected key "comment"/);

  // oldText beyond the schema maxLength.
  const oversized = patchBin(root, JSON.stringify({ edits: [{ oldText: 'a'.repeat(20001), newText: 'b' }] }));
  const oversizedAdapter = new CodexAdapter({ bin: oversized.bin, root });
  await assert.rejects(() => oversizedAdapter.generatePatchProposal(MESSAGES), /exceeds maxLength 20000/);
});

test('abort signal terminates the codex process with SIGTERM', async () => {
  const root = makeRoot();
  const pidFile = path.join(root, 'child.pid');
  const bin = writeBin(root, [
    "const fs = require('node:fs');",
    `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
    "process.stdin.resume();",
    "setInterval(() => {}, 1000);"
  ].join('\n'));
  const adapter = new CodexAdapter({ bin, root });

  const controller = new AbortController();
  const pending = adapter.generateChat(MESSAGES, { signal: controller.signal });
  await waitFor(() => fs.existsSync(pidFile));
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));

  controller.abort();
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  // The child must be gone — no orphan survives TOM's Stop.
  await waitFor(() => {
    try { process.kill(pid, 0); return false; } catch { return true; }
  });
});

test('timeout kills a hung codex run', async () => {
  const root = makeRoot();
  const bin = writeBin(root, "process.stdin.resume();\nsetInterval(() => {}, 1000);\n");
  const adapter = new CodexAdapter({ bin, root, timeoutMs: 200 });

  const started = Date.now();
  await assert.rejects(() => adapter.generateChat(MESSAGES), /timed out after 200ms/);
  assert.ok(Date.now() - started < 5000);
});

test('non-zero exit without output fails closed with bounded stderr', async () => {
  const root = makeRoot();
  const bin = writeBin(root, "process.stderr.write('session not found: abc\\n');\nprocess.exit(3);\n");
  const adapter = new CodexAdapter({ bin, root });

  await assert.rejects(
    () => adapter.generateChat(MESSAGES),
    /codex exec failed \(exit 3\)[\s\S]*session not found/
  );
});

test('--output-last-message provides final text when the stream carries none', async () => {
  const root = makeRoot();
  const bin = writeBin(root, [
    "const fs = require('node:fs');",
    "const argv = process.argv.slice(2);",
    "const file = argv[argv.indexOf('--output-last-message') + 1];",
    "const chunks = [];",
    "process.stdin.on('data', (chunk) => chunks.push(chunk));",
    "process.stdin.on('end', () => {",
    "  fs.writeFileSync(file, 'FALLBACK_MESSAGE');",
    "  process.exit(0);",
    "});",
    "process.stdin.resume();"
  ].join('\n'));
  const adapter = new CodexAdapter({ bin, root });

  const result = await adapter.generateChat(MESSAGES);
  assert.equal(result.content, 'FALLBACK_MESSAGE');
});

test('checkHealth probes the codex binary and never leaks environment', async () => {
  const root = makeRoot();
  const bin = writeBin(root, [
    "if (process.argv.includes('--version')) { process.stdout.write('codex-cli 0.0.0-test\\n'); process.exit(0); }",
    "process.exit(1);"
  ].join('\n'));
  const adapter = new CodexAdapter({ bin, root });
  const health = await adapter.checkHealth();
  assert.equal(health.configured, true);
  assert.equal(health.available, true);
  assert.equal(health.status, 'configured');
  assert.equal(health.version, 'codex-cli 0.0.0-test');

  const missing = new CodexAdapter({ bin: '/definitely/missing/codex', root });
  const missingHealth = await missing.checkHealth();
  assert.equal(missingHealth.configured, false);
  assert.equal(missingHealth.available, false);
  assert.equal(missingHealth.status, 'missing_binary');
});
