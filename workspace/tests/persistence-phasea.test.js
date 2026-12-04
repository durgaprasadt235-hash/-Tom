// Phase A: canonical contracts, durable persistence, unified approvals,
// persistent audit/evidence. These tests prove state survives a store
// restart (close + reopen on the same file), approvals keep their
// lifecycle semantics on the unified model, the audit log is
// append-only, and executions record canonical evidence.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-phasea-'));
process.env.TOM_DB_PATH = path.join(tmpDir, 'tom.db');

const persistence = require('../tools/persistence');
const contracts = require('../tools/contracts');
const approvalStore = require('../tools/approval-store');
const { createTaskStore } = require('../tools/task-session');

before(() => persistence.resetForTests());
after(() => { persistence.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); });

test('contracts validate canonical shapes and fail closed', () => {
  assert.throws(() => contracts.makeApproval({ kind: 'bogus', binding: {}, ttlMs: 1000 }), /approval\.kind/);
  assert.throws(() => contracts.makeApproval({ kind: 'file_edit', binding: { path: 'a.js' }, ttlMs: 1000 }), /sourceHash/);
  assert.throws(() => contracts.makeExecution({ tool: 'x', status: 'nope' }), /execution\.status/);
  const ok = contracts.makeApproval({ kind: 'runtime', binding: { action: { tool: 'terminal.run' }, args: {} }, ttlMs: 60000 });
  assert.equal(ok.status, 'pending');
});

test('unified approval lifecycle: create, consume once, reject reuse and expiry', () => {
  const approval = approvalStore.create({ kind: 'file_edit',
    binding: { path: 'src/a.js', edits: [{ oldText: 'a', newText: 'b' }], sourceHash: 'hash-1' } });
  assert.throws(() => approvalStore.consume(approval.id, { kind: 'file_edit', path: 'src/other.js' }), /does not match/);
  const consumed = approvalStore.consume(approval.id, { kind: 'file_edit', path: 'src/a.js' });
  assert.equal(consumed.status, 'consumed');
  assert.throws(() => approvalStore.consume(approval.id, { kind: 'file_edit', path: 'src/a.js' }), /already been used/);

  const short = approvalStore.create({ kind: 'runtime',
    binding: { action: { tool: 'terminal.run' }, args: {} }, ttlMs: 1 });
  return new Promise(resolve => setTimeout(() => {
    assert.throws(() => approvalStore.consume(short.id, { kind: 'runtime' }), /expired/);
    assert.equal(approvalStore.get(short.id).status, 'expired');
    resolve();
  }, 10));
});

test('runtime approvals stay bound to task authority revision', () => {
  const approval = approvalStore.create({ kind: 'runtime', taskId: 'task-1', revision: 3,
    binding: { action: { tool: 'runtime.start' }, args: { serviceId: 'web' } } });
  const stored = approvalStore.get(approval.id);
  assert.equal(stored.taskId, 'task-1');
  assert.equal(stored.revision, 3);
  const cancelled = approvalStore.cancelByTask('task-1');
  assert.deepEqual(cancelled, [approval.id]);
  assert.equal(approvalStore.get(approval.id).status, 'cancelled');
});

test('audit log is append-only at the database level', () => {
  persistence.audit.append({ event: 'test.event', entityType: 'test', entityId: 'x' });
  const entries = persistence.audit.list(500);
  assert.ok(entries.some(e => e.event === 'approval.created'));
  assert.ok(entries.some(e => e.event === 'approval.consumed'));
  const db = persistence.open();
  assert.throws(() => db.prepare("UPDATE audit_log SET event = 'x'").run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM audit_log').run(), /append-only/);
});

test('executions record canonical evidence with verification outcome', () => {
  const execution = contracts.makeExecution({ tool: 'terminal.run', inputs: { command: 'npm test' },
    status: 'succeeded', finishedAt: new Date().toISOString() });
  persistence.executions.insert(execution);
  const evidence = contracts.makeEvidence({ executionId: execution.id, tool: 'terminal.run',
    inputsHash: execution.inputsHash, stdout: 'ok', stderr: '', exitCode: 0,
    verification: contracts.makeVerification({ outcome: 'passed' }) });
  persistence.evidence.insert(evidence);
  const stored = persistence.evidence.byExecution(execution.id);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].exitCode, 0);
  assert.equal(stored[0].verification.outcome, 'passed');
  assert.equal(persistence.executions.get(execution.id).status, 'succeeded');
});

test('task, approval, and evidence state survives a store restart', () => {
  const store = createTaskStore();
  const session = store.create({ label: 'restart-check' });
  store.beginPlanning(session.taskId);
  const approval = approvalStore.create({ kind: 'runtime', taskId: session.taskId, revision: 1,
    binding: { action: { tool: 'terminal.run' }, args: { command: 'npm test' } } });

  persistence.close(); // simulate process restart
  const reopened = createTaskStore();
  const view = reopened.view(session.taskId);
  assert.equal(view.state, 'PLANNING');
  assert.equal(view.label, 'restart-check');
  assert.equal(approvalStore.get(approval.id).status, 'pending');
  assert.ok(persistence.tasks.events(session.taskId).length >= 2);
  assert.ok(persistence.audit.list(500).length > 0);
});
