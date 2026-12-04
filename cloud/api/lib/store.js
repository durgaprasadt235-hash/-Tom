'use strict';

const SYSTEM_AGENTS = [
  ['Planner Agent', 'System', 'Breaks down goals, creates plans, and assigns work to agents.', 'Planning, Strategy, Orchestration'],
  ['Code Agent', 'System', 'Implements code changes, builds features, and creates pull requests.', 'Coding, Refactor, PR'],
  ['Test Agent', 'System', 'Runs tests, validates results, and ensures quality.', 'Testing, Validation, CI'],
  ['Research Agent', 'Custom', 'Gathers, analyzes, and summarizes relevant information.', 'Research, Analysis, Summarization'],
  ['Doc Agent', 'Custom', 'Creates and updates project documentation and knowledge.', 'Docs, Knowledge, Markdown']
];

const INTEGRATIONS = ['GitHub', 'VS Code', 'Docker', 'Kubernetes', 'AWS', 'Azure', 'Databricks', 'Snowflake', 'PostgreSQL', 'Slack', 'Teams', 'Jira'];

function getSql() {
  const connectionString = process.env.DATABASE_URL;
  if (typeof connectionString !== 'string' || connectionString.trim() === '') return null;
  const { neon } = require('@neondatabase/serverless');
  return neon(connectionString);
}

async function ensureSchema(sql) {
  await sql`CREATE TABLE IF NOT EXISTS tom_projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'Application', status TEXT NOT NULL DEFAULT 'Active', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT, priority TEXT NOT NULL DEFAULT 'Medium', assignee TEXT NOT NULL DEFAULT 'TOM', progress INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'Queued', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'Custom', description TEXT NOT NULL DEFAULT '', capabilities TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Idle', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_workflows (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Active', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_executions (id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'Workflow', triggered_by TEXT NOT NULL DEFAULT 'User', status TEXT NOT NULL DEFAULT 'Queued', progress INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_logs (id BIGSERIAL PRIMARY KEY, level TEXT NOT NULL DEFAULT 'INFO', message TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_knowledge (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'Document', status TEXT NOT NULL DEFAULT 'Active', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_integrations (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'not_configured', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_messages (id BIGSERIAL PRIMARY KEY, role TEXT NOT NULL, content TEXT NOT NULL, model TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS tom_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  for (const [name, type, description, capabilities] of SYSTEM_AGENTS) {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    await sql`INSERT INTO tom_agents (id, name, type, description, capabilities) VALUES (${id}, ${name}, ${type}, ${description}, ${capabilities}) ON CONFLICT (id) DO NOTHING`;
  }
  for (const name of INTEGRATIONS) {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    await sql`INSERT INTO tom_integrations (id, name) VALUES (${id}, ${name}) ON CONFLICT (id) DO NOTHING`;
  }
}

async function log(sql, message, level = 'INFO') {
  await sql`INSERT INTO tom_logs (level, message) VALUES (${level}, ${message})`;
}

async function getState() {
  const sql = getSql();
  if (!sql) return { configured: false, projects: [], tasks: [], agents: [], workflows: [], executions: [], logs: [], knowledge: [], integrations: [], messages: [], settings: {} };
  await ensureSchema(sql);
  const [projects, tasks, agents, workflows, executions, logs, knowledge, integrations, messages, settingsRows] = await Promise.all([
    sql`SELECT * FROM tom_projects ORDER BY updated_at DESC LIMIT 50`,
    sql`SELECT * FROM tom_tasks ORDER BY updated_at DESC LIMIT 50`,
    sql`SELECT * FROM tom_agents ORDER BY name ASC`,
    sql`SELECT * FROM tom_workflows ORDER BY updated_at DESC LIMIT 50`,
    sql`SELECT * FROM tom_executions ORDER BY updated_at DESC LIMIT 50`,
    sql`SELECT * FROM tom_logs ORDER BY created_at DESC LIMIT 80`,
    sql`SELECT * FROM tom_knowledge ORDER BY created_at DESC LIMIT 50`,
    sql`SELECT * FROM tom_integrations ORDER BY name ASC`,
    sql`SELECT * FROM tom_messages ORDER BY created_at DESC LIMIT 30`,
    sql`SELECT * FROM tom_settings`
  ]);
  const settings = {};
  for (const row of settingsRows) settings[row.key] = row.value;
  return { configured: true, projects, tasks, agents, workflows, executions, logs, knowledge, integrations, messages: messages.reverse(), settings };
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = { getSql, ensureSchema, getState, log, newId };
