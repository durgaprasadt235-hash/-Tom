import type { AskHandlers, Msg } from './anthropic'
import { savedConversation } from '../ConversationHistory'

// Same-origin requests use TOM's existing provider, task and approval gateway.
let reachable = false
let task: { taskId: string; state: string; controls?: Record<string, boolean> } | null = null
let conversationId: string | null = null
export const currentConversation = () => conversationId
function notify() { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tom-conversation', {detail:{conversationId,task}})) }
let active: AbortController | null = null
const terminal = new Set(['COMPLETED', 'FAILED', 'CANCELLED'])

async function request(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || `TOM request failed (${response.status})`)
  return data
}

export async function warm() {
  reachable = false
  await request('/assistant/status', undefined, AbortSignal.timeout(3000))
  reachable = true
}
export const isConnected = () => reachable

export async function ask(prompt: string, history: Msg[], handlers: AskHandlers) {
  cancel()
  const controller = new AbortController()
  active = controller
  let poll: ReturnType<typeof setInterval> | null = null
  try {
    if (!task || terminal.has(task.state)) {
      // Create first, so an interruption can stop the authoritative server task.
      const created = await request('/task', { label: prompt.slice(0, 120) }, controller.signal)
      if (controller.signal.aborted) return { text: '', tools: [] }
      if (!created.task?.taskId) throw new Error('TOM did not return a task session')
      task = { taskId: String(created.task.taskId), state: String(created.task.state), controls: created.task.controls }
      notify()
    }
    const taskId = task!.taskId
    poll = setInterval(() => {
      void request(`/task/${encodeURIComponent(taskId)}`).then(value => {
        if (!controller.signal.aborted && active === controller && value.task) { task = value.task; notify() }
      }).catch(() => {})
    }, 750)
    const data = await request('/chat', {
      message: prompt,
      surface: 'assistant-voice',
      ...(conversationId ? { conversationId } : {}),
      history: history.filter(m => typeof m.content === 'string').slice(-16),
      taskId: task!.taskId,
    }, controller.signal)
    if (controller.signal.aborted) return { text: '', tools: [] }
    task = data.task || null
    conversationId = data.conversation?.id || conversationId
    notify()
    reachable = true
    const tools: string[] = Array.isArray(data.toolsUsed) ? data.toolsUsed : []
    for (const tool of tools) handlers.onTool(tool)
    const text = String(data.reply || data.error || '')
    handlers.onText(text)
    return { text, tools }
  } catch (error) {
    if (controller.signal.aborted) return { text: '', tools: [] }
    reachable = false
    throw error
  } finally {
    if (poll) clearInterval(poll)
    if (active === controller) active = null
  }
}

export function cancel() {
  if (!active) return
  active.abort()
  active = null
  const previous = task
  task = null
  if (previous && !terminal.has(previous.state)) {
    // Aborting fetch alone does not stop the provider or invalidate approvals.
    void request(`/task/${encodeURIComponent(previous.taskId)}/stop`, {}).catch(() => {})
  }
}

export function newConversation() {
  const previous = task
  active?.abort(); active = null; task = null; conversationId = null; notify()
  if (previous && !terminal.has(previous.state)) void request(`/task/${encodeURIComponent(previous.taskId)}/stop`, {surface:'assistant-voice'}).catch(() => {})
}
export async function continueConversation(id: string) {
  if (id !== conversationId) newConversation()
  const detail = await savedConversation(id)
  conversationId = id; task = detail.liveTask; notify()
  return detail
}
export async function controlTask(action: 'pause' | 'resume' | 'stop') {
  if (!task) throw new Error('No active task')
  const result = await request(`/task/${encodeURIComponent(task.taskId)}/${action}`, {surface:'assistant-voice'})
  task = result.task || task
  if (action === 'stop') { active?.abort(); active = null }
  notify(); return task
}
export function recordControl(action: string) {
  if (!conversationId) return
  void request(`/api/conversations/${encodeURIComponent(conversationId)}/controls`, {action,surface:'assistant-voice'}).catch(() => {})
}
