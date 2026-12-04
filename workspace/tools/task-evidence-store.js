// Applied-task evidence on the canonical evidence contract (Phase A).
//
// Every applied edit records an Evidence contract record in the durable
// store (tools/persistence.js): tool, path, inputs hash, application and
// diagnostics results, terminal verification outcome, and timestamps.
// getLatestByPath returns the newest stored record for a path, so TOM's
// verification claims derive from persisted evidence, not memory. The
// previous in-memory API is preserved for existing callers and tests.
const contracts = require('./contracts');
const persistence = require('./persistence');

function recordAppliedTask(record) {
  if (!record || typeof record.path !== "string" || !record.path) {
    throw new Error("Applied task evidence requires a path");
  }
  const appliedAt = record.appliedAt || new Date().toISOString();
  const verifiedAt = record.verifiedAt || new Date().toISOString();
  const terminal = record.terminal ? { ...record.terminal } : null;
  const evidence = contracts.makeEvidence({
    tool: 'vscode.file.apply_edit',
    path: record.path,
    inputsHash: contracts.hashInputs({ approvalId: record.approvalId, edits: record.edits }),
    result: {
      approvalId: record.approvalId,
      path: record.path,
      edits: Array.isArray(record.edits) ? record.edits.map((edit) => ({ ...edit })) : [],
      application: record.application ? { ...record.application } : null,
      diagnostics: record.diagnostics ? { ...record.diagnostics } : null,
      terminal,
      appliedAt,
      verifiedAt
    },
    exitCode: terminal && Number.isInteger(terminal.exitCode) ? terminal.exitCode : null,
    verification: terminal
      ? contracts.makeVerification({ outcome: terminal.exitCode === 0 ? 'passed' : 'failed', checkedAt: verifiedAt })
      : null,
    recordedAt: verifiedAt
  });
  persistence.evidence.insert(evidence);
  persistence.audit.append({ event: 'evidence.recorded', entityType: 'evidence', entityId: evidence.id,
    detail: { tool: evidence.tool, path: record.path } });
  return { ...evidence.result };
}

function getLatestByPath(path) {
  const evidence = persistence.evidence.latestByPath(path);
  return evidence ? { ...evidence.result } : null;
}

function updateVerification(path, diagnostics, terminal) {
  const current = getLatestByPath(path);
  if (!current) return null;
  return recordAppliedTask({
    ...current,
    diagnostics,
    terminal: terminal || current.terminal,
    verifiedAt: new Date().toISOString()
  });
}

function resetForTests() {
  persistence.resetForTests();
}

module.exports = { recordAppliedTask, getLatestByPath, updateVerification, resetForTests };
