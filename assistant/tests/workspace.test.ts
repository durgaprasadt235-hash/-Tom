import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as workspace from '../src/lib/workspace'
const handlers = { onText: (_s: string) => {}, onTool: (_s: string) => {} }

test('workspace preserves task authority for approvals and creates a fresh task after completion', async () => {
  const original = globalThis.fetch
  const calls: { path: string; body: any }[] = []
  let next = 0
  globalThis.fetch = async (input, init) => {
    const path = String(input), body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ path, body })
    if (path === '/task') return Response.json({ task: { taskId: `t${++next}`, state: 'IDLE' } })
    return Response.json({ reply: 'TOM reply', toolsUsed: ['runtime.status'], task: { taskId: body.taskId, state: body.message === 'start service' ? 'WAITING_FOR_APPROVAL' : 'COMPLETED' } })
  }
  try {
    const text: string[] = [], tools: string[] = []
    await workspace.ask('start service', [], { onText: s => text.push(s), onTool: s => tools.push(s) })
    await workspace.ask('approve execution pending-id', [], handlers)
    await workspace.ask('next question', [], handlers)
    assert.equal(calls.filter(c => c.path === '/task').length, 2)
    assert.deepEqual(calls.filter(c => c.path === '/chat').map(c => c.body.taskId), ['t1', 't1', 't2'])
    assert.ok(calls.filter(c => c.path === '/chat').every(c => c.body.surface === 'assistant-voice'))
    assert.deepEqual(text, ['TOM reply'])
    assert.deepEqual(tools, ['runtime.status'])
  } finally { globalThis.fetch = original }
})

test('barge-in stops the authoritative task as well as aborting the HTTP request', async () => {
  const original = globalThis.fetch
  const calls: string[] = []
  let chatStarted!: () => void
  const started = new Promise<void>(r => { chatStarted = r })
  globalThis.fetch = async (input, init) => {
    const path = String(input); calls.push(path)
    if (path === '/task') return Response.json({ task: { taskId: 'interrupt-me', state: 'IDLE' } })
    if (path.endsWith('/stop')) return Response.json({})
    chatStarted()
    return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  }
  try {
    const answer = workspace.ask('long task', [], handlers)
    await started
    workspace.cancel()
    assert.deepEqual(await answer, { text: '', tools: [] })
    assert.ok(calls.includes('/task/interrupt-me/stop'))
  } finally { globalThis.fetch = original }
})

test('assistant adapter reaches the canonical server and receives authoritative task results', async () => {
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const { app, providerGateway } = require('../../workspace/server.js')
  const generate = providerGateway.generateChat
  providerGateway.generateChat = async () => ({ content: 'Canonical TOM connected.', provider: 'test', model: 'test' })
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(r => server.once('listening', r))
  const original = globalThis.fetch
  const base = `http://127.0.0.1:${server.address().port}`
  globalThis.fetch = (input, init) => original(new URL(String(input), base), init)
  try {
    await workspace.warm()
    assert.equal(workspace.isConnected(), true)
    const answer = await workspace.ask('Hello TOM', [], handlers)
    assert.equal(answer.text, 'Canonical TOM connected.')
    assert.equal((await original(base + '/assistant/')).status, 200)
    assert.match(await (await original(base + '/')).text(), /Voice assistant/)
  } finally {
    globalThis.fetch = original
    providerGateway.generateChat = generate
    await new Promise<void>(r => server.close(() => r()))
  }
})
