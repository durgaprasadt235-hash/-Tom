// File-edit approvals on the unified approval model (Phase A).
//
// A proposed edit is never written to disk. It is recorded as a
// persisted file_edit approval with a unique, single-use, expiring id,
// bound to the target path and the source hash at proposal time. Only
// vscode.file.apply_edit may consume an approval, and only after
// validating id, path, expiry, and single-use state (see
// tools/approval-store.js). This module preserves the previous
// in-memory store's exported API for existing callers and tests.
const approvalStore = require('./approval-store');

const APPROVAL_TTL_MS = approvalStore.DEFAULT_TTL_MS;

function createApproval(relativePath, edits, sourceHash, verification = null) {
  const approval = approvalStore.create({
    kind: 'file_edit',
    binding: { path: relativePath, edits, sourceHash, verification }
  });
  return approval.id;
}

function getApproval(approvalId) {
  const approval = approvalStore.get(approvalId);
  if (!approval || approval.kind !== 'file_edit') return null;
  const view = {
    approvalId: approval.id,
    path: approval.binding.path,
    edits: approval.binding.edits,
    sourceHash: approval.binding.sourceHash,
    verification: approval.binding.verification ?? null,
    createdAt: Date.parse(approval.createdAt),
    used: approval.status === 'consumed'
  };
  // expiresAt writes through to the persisted record, preserving the
  // previous store's live-object behavior for callers that adjust it.
  let expiresAtMs = Date.parse(approval.expiresAt);
  Object.defineProperty(view, 'expiresAt', {
    enumerable: true,
    get: () => expiresAtMs,
    set: (value) => {
      expiresAtMs = value;
      require('./persistence').approvals.setExpiry(approval.id, new Date(value).toISOString());
    }
  });
  return view;
}

// Validates and marks an approval as used. Throws a safe, non-leaky error
// for every rejection case (unknown/used/expired/mismatched path).
function consumeApproval(approvalId, relativePath) {
  const approval = approvalStore.consume(approvalId, { kind: 'file_edit', path: relativePath });
  return {
    approvalId: approval.id,
    path: approval.binding.path,
    edits: approval.binding.edits,
    sourceHash: approval.binding.sourceHash,
    verification: approval.binding.verification ?? null,
    createdAt: Date.parse(approval.createdAt),
    expiresAt: Date.parse(approval.expiresAt),
    used: true
  };
}

function cancelApproval(approvalId) {
  if (typeof approvalId !== 'string') return null;
  const before = getApproval(approvalId);
  approvalStore.cancel(approvalId);
  return before;
}

function resetForTests() {
  approvalStore.resetForTests();
}

module.exports = { createApproval, getApproval, consumeApproval, cancelApproval, resetForTests, APPROVAL_TTL_MS };
