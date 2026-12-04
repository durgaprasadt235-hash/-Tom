// Canonical TOM control-plane contracts (Phase A).
//
// One definition for each control-plane entity — Project, Task, Action,
// Tool, Approval, Execution, Evidence, Verification — shared by every
// store and tool. Shapes are validated here so malformed records fail
// closed at the boundary instead of corrupting persisted state.
//
// These contracts are the persistence schema's source of truth: the
// repository layer (persistence.js) stores exactly these fields, and
// TOM derives execution claims from stored Evidence records, never from
// model-generated assumptions.
const crypto = require('node:crypto');

const APPROVAL_KINDS = Object.freeze(['file_edit', 'runtime']);
const APPROVAL_STATUSES = Object.freeze(['pending', 'consumed', 'cancelled', 'expired', 'rejected']);
const EXECUTION_STATUSES = Object.freeze(['running', 'succeeded', 'failed', 'cancelled', 'timed_out']);
const VERIFICATION_OUTCOMES = Object.freeze(['passed', 'failed', 'not_run', 'unavailable']);

function fail(message) { throw new Error(message); }
function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function requireString(value, field) {
  if (typeof value !== 'string' || !value) fail(`Contract violation: ${field} must be a non-empty string`);
  return value;
}
function optionalString(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') fail(`Contract violation: ${field} must be a string`);
  return value;
}
function requireEnum(value, allowed, field) {
  if (!allowed.includes(value)) fail(`Contract violation: ${field} must be one of ${allowed.join(', ')}`);
  return value;
}
function hashInputs(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex');
}

function makeProject({ id, name, rootPath, createdAt = new Date().toISOString() } = {}) {
  return {
    id: requireString(id, 'project.id'),
    name: requireString(name, 'project.name'),
    rootPath: requireString(rootPath, 'project.rootPath'),
    createdAt
  };
}

function makeTask({ taskId, projectId = null, label = null, state, revision = 1, instruction = null,
  createdAt, updatedAt } = {}) {
  return {
    taskId: requireString(taskId, 'task.taskId'),
    projectId: optionalString(projectId, 'task.projectId'),
    label: optionalString(label, 'task.label'),
    state: requireString(state, 'task.state'),
    revision: Number.isInteger(revision) && revision >= 1 ? revision : fail('Contract violation: task.revision must be a positive integer'),
    instruction: optionalString(instruction, 'task.instruction'),
    createdAt: requireString(createdAt, 'task.createdAt'),
    updatedAt: requireString(updatedAt, 'task.updatedAt')
  };
}

// An Action is a proposed, governable unit of work. `binding` carries the
// kind-specific facts an approval is bound to (path+sourceHash for edits,
// prepared action+args for runtime), so drift can be detected at consume
// time without re-deriving intent.
function makeApproval({ id = crypto.randomUUID(), kind, projectId = null, taskId = null, revision = null,
  binding, ttlMs, createdAtMs = Date.now() } = {}) {
  requireEnum(kind, APPROVAL_KINDS, 'approval.kind');
  if (!isRecord(binding)) fail('Contract violation: approval.binding must be an object');
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) fail('Contract violation: approval.ttlMs must be a positive integer');
  if (kind === 'file_edit') {
    requireString(binding.path, 'approval.binding.path');
    requireString(binding.sourceHash, 'approval.binding.sourceHash');
    if (!Array.isArray(binding.edits)) fail('Contract violation: approval.binding.edits must be an array');
  } else {
    if (!isRecord(binding.action)) fail('Contract violation: approval.binding.action must be an object');
    if (!isRecord(binding.args)) fail('Contract violation: approval.binding.args must be an object');
  }
  return {
    id, kind,
    projectId: optionalString(projectId, 'approval.projectId'),
    taskId: optionalString(taskId, 'approval.taskId'),
    revision: revision === null || Number.isInteger(revision) ? revision : fail('Contract violation: approval.revision must be an integer or null'),
    binding,
    status: 'pending',
    createdAt: new Date(createdAtMs).toISOString(),
    expiresAt: new Date(createdAtMs + ttlMs).toISOString(),
    consumedAt: null
  };
}

function makeExecution({ id = crypto.randomUUID(), tool, projectId = null, taskId = null, approvalId = null,
  inputs = null, status = 'running', startedAt = new Date().toISOString(), finishedAt = null } = {}) {
  return {
    id,
    tool: requireString(tool, 'execution.tool'),
    projectId: optionalString(projectId, 'execution.projectId'),
    taskId: optionalString(taskId, 'execution.taskId'),
    approvalId: optionalString(approvalId, 'execution.approvalId'),
    inputsHash: hashInputs(inputs),
    status: requireEnum(status, EXECUTION_STATUSES, 'execution.status'),
    startedAt, finishedAt
  };
}

// Evidence is what actually happened, recorded from tool output — never
// from a model's description of it.
function makeEvidence({ id = crypto.randomUUID(), executionId = null, tool, projectId = null, taskId = null,
  path = null, inputsHash = null, result = null, stdout = null, stderr = null, exitCode = null,
  verification = null, recordedAt = new Date().toISOString() } = {}) {
  if (verification !== null && !isRecord(verification)) fail('Contract violation: evidence.verification must be an object or null');
  return {
    id,
    executionId: optionalString(executionId, 'evidence.executionId'),
    tool: requireString(tool, 'evidence.tool'),
    projectId: optionalString(projectId, 'evidence.projectId'),
    taskId: optionalString(taskId, 'evidence.taskId'),
    path: optionalString(path, 'evidence.path'),
    inputsHash: optionalString(inputsHash, 'evidence.inputsHash'),
    result, stdout, stderr,
    exitCode: exitCode === null || Number.isInteger(exitCode) ? exitCode : fail('Contract violation: evidence.exitCode must be an integer or null'),
    verification,
    recordedAt
  };
}

function makeVerification({ outcome, detail = null, checkedAt = new Date().toISOString() } = {}) {
  return {
    outcome: requireEnum(outcome, VERIFICATION_OUTCOMES, 'verification.outcome'),
    detail: optionalString(detail, 'verification.detail'),
    checkedAt
  };
}

module.exports = {
  APPROVAL_KINDS, APPROVAL_STATUSES, EXECUTION_STATUSES, VERIFICATION_OUTCOMES,
  hashInputs, makeProject, makeTask, makeApproval, makeExecution, makeEvidence, makeVerification
};
