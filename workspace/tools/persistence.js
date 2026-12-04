// Durable persistence for the TOM control plane (Phase A).
//
// SQLite via Node's built-in node:sqlite driver (Node >= 23.4; zero
// native dependencies). All state lives behind this repository layer so
// a Postgres implementation can replace it later without touching
// callers. Records follow tools/contracts.js shapes.
//
// Database location: TOM_DB_PATH env var. When unset the store is
// in-memory (test isolation per process); server.js sets a file path so
// state survives restarts. The audit log is append-only: the repository
// exposes no update/delete for it, and database triggers reject them.
const fs = require('node:fs');
const path = require('node:path');

let db = null;
let dbPath = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY, project_id TEXT, label TEXT, state TEXT NOT NULL,
  revision INTEGER NOT NULL, instruction TEXT, session_json TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, at TEXT NOT NULL,
  type TEXT NOT NULL, state TEXT, detail TEXT
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, project_id TEXT, task_id TEXT,
  revision INTEGER, binding_json TEXT NOT NULL, status TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, consumed_at TEXT
);
CREATE TABLE IF NOT EXISTS executions (
  id TEXT PRIMARY KEY, tool TEXT NOT NULL, project_id TEXT, task_id TEXT,
  approval_id TEXT, inputs_hash TEXT NOT NULL, status TEXT NOT NULL,
  started_at TEXT NOT NULL, finished_at TEXT
);
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY, execution_id TEXT, tool TEXT NOT NULL, project_id TEXT,
  task_id TEXT, path TEXT, inputs_hash TEXT, record_json TEXT NOT NULL, recorded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL,
  event TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT, detail_json TEXT
);
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
`;

function open() {
  if (db) return db;
  const { DatabaseSync } = require('node:sqlite');
  dbPath = process.env.TOM_DB_PATH || ':memory:';
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

function close() {
  if (db) { db.close(); db = null; dbPath = null; }
}

function resetForTests() {
  const store = open();
  // Test-only reset: drop and recreate so append-only triggers do not
  // block isolation. Never called by production code paths.
  store.exec(`DROP TABLE IF EXISTS audit_log; DROP TABLE IF EXISTS evidence;
    DROP TABLE IF EXISTS executions; DROP TABLE IF EXISTS approvals;
    DROP TABLE IF EXISTS task_events; DROP TABLE IF EXISTS tasks; DROP TABLE IF EXISTS projects;
    DROP TABLE IF EXISTS settings;`);
  store.exec(SCHEMA);
}

const parse = (text, fallback = null) => { try { return JSON.parse(text); } catch { return fallback; } };

const projects = {
  upsert(project) {
    open().prepare(`INSERT INTO projects (id, name, root_path, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, root_path = excluded.root_path`)
      .run(project.id, project.name, project.rootPath, project.createdAt);
    return project;
  },
  get(id) {
    const row = open().prepare('SELECT * FROM projects WHERE id = ?').get(id);
    return row ? { id: row.id, name: row.name, rootPath: row.root_path, createdAt: row.created_at } : null;
  },
  list() {
    return open().prepare('SELECT * FROM projects ORDER BY created_at').all()
      .map(row => ({ id: row.id, name: row.name, rootPath: row.root_path, createdAt: row.created_at }));
  }
};

const settings = {
  get(key) {
    const row = open().prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : null;
  },
  set(key, value) {
    open().prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .run(key, String(value), new Date().toISOString());
    return String(value);
  }
};

const tasks = {
  save(session) {
    open().prepare(`INSERT INTO tasks (task_id, project_id, label, state, revision, instruction, session_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET project_id = excluded.project_id, label = excluded.label,
        state = excluded.state, revision = excluded.revision, instruction = excluded.instruction,
        session_json = excluded.session_json, updated_at = excluded.updated_at`)
      .run(session.taskId, session.projectId || null, session.label || null, session.state,
        session.revision, session.instruction || null, JSON.stringify(session),
        session.createdAt, session.updatedAt);
  },
  get(taskId) {
    const row = open().prepare('SELECT session_json FROM tasks WHERE task_id = ?').get(taskId);
    return row ? parse(row.session_json) : null;
  },
  list() {
    return open().prepare('SELECT session_json FROM tasks ORDER BY created_at').all()
      .map(row => parse(row.session_json)).filter(Boolean);
  },
  recordEvent(taskId, event) {
    open().prepare('INSERT INTO task_events (task_id, at, type, state, detail) VALUES (?, ?, ?, ?, ?)')
      .run(taskId, event.at, event.type, event.state || null, event.detail ? JSON.stringify(event.detail) : null);
  },
  clear() {
    open().exec('DELETE FROM task_events; DELETE FROM tasks;');
  },
  events(taskId) {
    return open().prepare('SELECT at, type, state, detail FROM task_events WHERE task_id = ? ORDER BY id').all(taskId)
      .map(row => ({ at: row.at, type: row.type, state: row.state, ...(row.detail ? { detail: parse(row.detail) } : {}) }));
  }
};

function approvalFromRow(row) {
  if (!row) return null;
  return { id: row.id, kind: row.kind, projectId: row.project_id, taskId: row.task_id,
    revision: row.revision, binding: parse(row.binding_json, {}), status: row.status,
    createdAt: row.created_at, expiresAt: row.expires_at, consumedAt: row.consumed_at };
}

const approvals = {
  insert(approval) {
    open().prepare(`INSERT INTO approvals (id, kind, project_id, task_id, revision, binding_json, status, created_at, expires_at, consumed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(approval.id, approval.kind, approval.projectId, approval.taskId, approval.revision,
        JSON.stringify(approval.binding), approval.status, approval.createdAt, approval.expiresAt, approval.consumedAt);
    return approval;
  },
  get(id) {
    if (typeof id !== 'string') return null;
    return approvalFromRow(open().prepare('SELECT * FROM approvals WHERE id = ?').get(id));
  },
  setExpiry(id, expiresAtIso) {
    open().prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(expiresAtIso, id);
  },
  setStatus(id, status, consumedAt = null) {
    open().prepare('UPDATE approvals SET status = ?, consumed_at = ? WHERE id = ?').run(status, consumedAt, id);
    return approvals.get(id);
  },
  listPending() {
    return open().prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at").all().map(approvalFromRow);
  },
  listPendingByTask(taskId) {
    return open().prepare("SELECT * FROM approvals WHERE status = 'pending' AND task_id = ? ORDER BY created_at").all(taskId).map(approvalFromRow);
  },
  countPending() {
    return open().prepare("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'").get().n;
  }
};

const executions = {
  insert(execution) {
    open().prepare(`INSERT INTO executions (id, tool, project_id, task_id, approval_id, inputs_hash, status, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(execution.id, execution.tool, execution.projectId, execution.taskId, execution.approvalId,
        execution.inputsHash, execution.status, execution.startedAt, execution.finishedAt);
    return execution;
  },
  finish(id, status, finishedAt = new Date().toISOString()) {
    open().prepare('UPDATE executions SET status = ?, finished_at = ? WHERE id = ?').run(status, finishedAt, id);
  },
  get(id) {
    const row = open().prepare('SELECT * FROM executions WHERE id = ?').get(id);
    return row ? { id: row.id, tool: row.tool, projectId: row.project_id, taskId: row.task_id,
      approvalId: row.approval_id, inputsHash: row.inputs_hash, status: row.status,
      startedAt: row.started_at, finishedAt: row.finished_at } : null;
  },
  list(limit = 100) {
    return open().prepare('SELECT * FROM executions ORDER BY started_at DESC LIMIT ?').all(limit)
      .map(row => executions.get(row.id));
  }
};

const evidence = {
  insert(record) {
    open().prepare(`INSERT INTO evidence (id, execution_id, tool, project_id, task_id, path, inputs_hash, record_json, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(record.id, record.executionId, record.tool, record.projectId, record.taskId,
        record.path, record.inputsHash, JSON.stringify(record), record.recordedAt);
    return record;
  },
  latestByPath(recordPath) {
    const row = open().prepare('SELECT record_json FROM evidence WHERE path = ? ORDER BY recorded_at DESC, rowid DESC LIMIT 1').get(recordPath);
    return row ? parse(row.record_json) : null;
  },
  byExecution(executionId) {
    return open().prepare('SELECT record_json FROM evidence WHERE execution_id = ? ORDER BY recorded_at').all(executionId)
      .map(row => parse(row.record_json)).filter(Boolean);
  },
  list(limit = 100) {
    return open().prepare('SELECT record_json FROM evidence ORDER BY recorded_at DESC LIMIT ?').all(limit)
      .map(row => parse(row.record_json)).filter(Boolean);
  }
};

const audit = {
  append({ actor = 'tom', event, entityType, entityId = null, detail = null }) {
    if (typeof event !== 'string' || !event || typeof entityType !== 'string' || !entityType) {
      throw new Error('Audit entries require an event and entityType');
    }
    open().prepare('INSERT INTO audit_log (at, actor, event, entity_type, entity_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), actor, event, entityType, entityId, detail ? JSON.stringify(detail) : null);
  },
  list(limit = 200) {
    return open().prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit)
      .map(row => ({ id: row.id, at: row.at, actor: row.actor, event: row.event,
        entityType: row.entity_type, entityId: row.entity_id, detail: row.detail_json ? parse(row.detail_json) : null }));
  }
};

module.exports = { open, close, resetForTests, projects, settings, tasks, approvals, executions, evidence, audit };
