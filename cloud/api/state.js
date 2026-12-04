'use strict';

const { getSql, ensureSchema, getState, log, newId } = require('./lib/store');

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') return res.status(200).json(await getState());
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const sql = getSql();
    if (!sql) return res.status(503).json({ error: 'Database is not configured' });
    await ensureSchema(sql);
    const body = req.body || {};
    const action = String(body.action || '');
    if (action === 'create_project') {
      const id = newId('project');
      await sql`INSERT INTO tom_projects (id, name, type) VALUES (${id}, ${String(body.name || 'Untitled Project')}, ${String(body.type || 'Application')})`;
      await log(sql, `Project created: ${String(body.name || 'Untitled Project')}`);
    } else if (action === 'create_task') {
      const id = newId('task');
      await sql`INSERT INTO tom_tasks (id, title, project_id, priority, assignee, status) VALUES (${id}, ${String(body.title || 'Untitled Task')}, ${body.projectId || null}, ${String(body.priority || 'Medium')}, ${String(body.assignee || 'TOM')}, 'Queued')`;
      await log(sql, `Task created: ${String(body.title || 'Untitled Task')}`);
    } else if (action === 'update_task') {
      await sql`UPDATE tom_tasks SET status = ${String(body.status || 'Queued')}, progress = ${Number(body.progress || 0)}, updated_at = now() WHERE id = ${String(body.id || '')}`;
      await log(sql, `Task updated: ${String(body.id || '')} -> ${String(body.status || 'Queued')}`);
    } else if (action === 'create_agent') {
      const id = newId('agent');
      await sql`INSERT INTO tom_agents (id, name, type, description, capabilities) VALUES (${id}, ${String(body.name || 'Custom Agent')}, 'Custom', ${String(body.description || '')}, ${String(body.capabilities || '')})`;
      await log(sql, `Agent created: ${String(body.name || 'Custom Agent')}`);
    } else if (action === 'create_workflow') {
      const id = newId('workflow');
      await sql`INSERT INTO tom_workflows (id, name, description) VALUES (${id}, ${String(body.name || 'Untitled Workflow')}, ${String(body.description || '')})`;
      await log(sql, `Workflow created: ${String(body.name || 'Untitled Workflow')}`);
    } else if (action === 'run_workflow') {
      const id = newId('run');
      await sql`INSERT INTO tom_executions (id, title, type, triggered_by, status, progress) VALUES (${id}, ${String(body.name || 'Workflow run')}, 'Workflow', 'User', 'Queued', 0)`;
      await log(sql, `Execution queued: ${String(body.name || 'Workflow run')}`);
    } else if (action === 'add_knowledge') {
      const id = newId('knowledge');
      await sql`INSERT INTO tom_knowledge (id, title, kind) VALUES (${id}, ${String(body.title || 'Untitled Knowledge')}, ${String(body.kind || 'Document')})`;
      await log(sql, `Knowledge added: ${String(body.title || 'Untitled Knowledge')}`);
    } else if (action === 'save_settings') {
      await sql`INSERT INTO tom_settings (key, value) VALUES ('workspace_name', ${String(body.workspaceName || 'TOM Platform v2.0')}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
      await log(sql, 'Workspace settings saved');
    } else {
      return res.status(400).json({ error: 'Unknown action' });
    }
    return res.status(200).json(await getState());
  } catch {
    return res.status(500).json({ error: 'TOM state unavailable' });
  }
};
