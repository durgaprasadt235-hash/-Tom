'use strict';

const { getSql, ensureSchema, log, newId } = require('./lib/store');

const MODELS = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'deepseek-ai/deepseek-v4-flash-0731',
  'moonshotai/kimi-k3',
  'z-ai/glm-5.3',
  'poolside/laguna-xs-2.1',
  'nvidia/nemotron-3-super-120b-a12b',
  'openai/gpt-oss-20b'
];

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const message = String((req.body && req.body.message) || '').trim();
  if (!message) return res.status(400).json({ error: 'Message is required' });
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'NVIDIA model is not configured on Vercel. Add NVIDIA_API_KEY in Vercel Environment Variables.' });
  const sql = getSql();
  let taskId = null;
  try {
    if (sql) {
      await ensureSchema(sql);
      taskId = newId('task');
      await sql`INSERT INTO tom_tasks (id, title, assignee, status, progress) VALUES (${taskId}, ${message.slice(0, 120)}, 'TOM AI Assistant', 'Running', 10)`;
      await sql`INSERT INTO tom_messages (role, content) VALUES ('user', ${message})`;
      await log(sql, `Assistant task started: ${message.slice(0, 80)}`);
    }
    let lastStatus = null;
    for (const model of MODELS) {
      const response = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'You are TOM, an AI orchestration platform assistant. Answer directly, plan governed work, and never claim execution happened unless evidence is provided.' },
            { role: 'user', content: message }
          ],
          max_tokens: 1000,
          chat_template_kwargs: { thinking: false }
        })
      });
      lastStatus = response.status;
      if (!response.ok) continue;
      const data = await response.json();
      const reply = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!reply) continue;
      if (sql) {
        await sql`INSERT INTO tom_messages (role, content, model) VALUES ('assistant', ${reply}, ${model})`;
        await sql`UPDATE tom_tasks SET status = 'Completed', progress = 100, updated_at = now() WHERE id = ${taskId}`;
        await log(sql, `Assistant task completed with ${model}`);
      }
      return res.status(200).json({ reply, model, task: { taskId: taskId || 'cloud-task', state: 'COMPLETED' }, toolsUsed: [] });
    }
    if (sql && taskId) {
      await sql`UPDATE tom_tasks SET status = 'Failed', updated_at = now() WHERE id = ${taskId}`;
      await log(sql, `Assistant task failed: NVIDIA HTTP ${lastStatus || 'unavailable'}`, 'ERROR');
    }
    return res.status(502).json({ error: 'NVIDIA model request failed' });
  } catch {
    return res.status(500).json({ error: 'TOM assistant unavailable' });
  }
};
