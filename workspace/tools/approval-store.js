// Unified TOM approval model (Phase A).
//
// One approval implementation for every consequential action:
//   * file_edit — bound to path + source hash + edits (stale-edit detection)
//   * runtime   — bound to the prepared action + args + optional task
//                 authority revision (drift rejected at consume time)
//
// Every approval is a persisted contract record (tools/contracts.js):
// UUID id, expiry, single-use consumption. Consumption validates kind,
// expiry, single-use state, and the caller's binding expectations, and
// every lifecycle transition is written to the append-only audit log.
// Errors stay safe and non-leaky, matching the previous stores.
const contracts = require('./contracts');
const persistence = require('./persistence');

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes, as before

function create({ kind, binding, projectId = null, taskId = null, revision = null, ttlMs = DEFAULT_TTL_MS }) {
  const approval = contracts.makeApproval({ kind, binding, projectId, taskId, revision, ttlMs });
  persistence.approvals.insert(approval);
  persistence.audit.append({ event: 'approval.created', entityType: 'approval', entityId: approval.id,
    detail: { kind, taskId, revision } });
  return approval;
}

function get(id) {
  return persistence.approvals.get(id);
}

// Validates and consumes an approval exactly once. `expect` carries the
// caller's binding facts: { path } for file edits. Runtime drift checks
// (re-preparing the action) stay with the runtime gateway, which calls
// consume() only after its own stale-action comparison passes.
function consume(id, { kind, path = null } = {}) {
  if (typeof id !== 'string' || !id) throw new Error('A valid approvalId is required');
  const approval = persistence.approvals.get(id);
  if (!approval || approval.kind !== kind) throw new Error('Unknown or invalid approval');
  if (approval.status === 'consumed') throw new Error('Approval has already been used');
  if (approval.status !== 'pending') throw new Error('Unknown or invalid approval');
  if (Date.now() > Date.parse(approval.expiresAt)) {
    persistence.approvals.setStatus(id, 'expired');
    persistence.audit.append({ event: 'approval.expired', entityType: 'approval', entityId: id, detail: { kind } });
    throw new Error('Approval has expired');
  }
  if (kind === 'file_edit' && (typeof path !== 'string' || path !== approval.binding.path)) {
    throw new Error('Approval does not match the requested path');
  }
  const consumed = persistence.approvals.setStatus(id, 'consumed', new Date().toISOString());
  persistence.audit.append({ event: 'approval.consumed', entityType: 'approval', entityId: id, detail: { kind } });
  return consumed;
}

function cancel(id, status = 'cancelled') {
  const approval = persistence.approvals.get(id);
  if (!approval || approval.status !== 'pending') return approval || null;
  const updated = persistence.approvals.setStatus(id, status);
  persistence.audit.append({ event: `approval.${status}`, entityType: 'approval', entityId: id, detail: { kind: approval.kind } });
  return updated;
}

function cancelByTask(taskId) {
  if (typeof taskId !== 'string') return [];
  const cancelled = [];
  for (const approval of persistence.approvals.listPendingByTask(taskId)) {
    cancel(approval.id);
    cancelled.push(approval.id);
  }
  return cancelled;
}

function expireStale() {
  const now = Date.now();
  for (const approval of persistence.approvals.listPending()) {
    if (Date.parse(approval.expiresAt) <= now) {
      persistence.approvals.setStatus(approval.id, 'expired');
      persistence.audit.append({ event: 'approval.expired', entityType: 'approval', entityId: approval.id, detail: { kind: approval.kind } });
    }
  }
}

function resetForTests() {
  persistence.resetForTests();
}

module.exports = { create, get, consume, cancel, cancelByTask, expireStale, resetForTests, DEFAULT_TTL_MS };
