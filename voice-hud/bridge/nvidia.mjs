/**
 * TOM's NVIDIA brain.
 *
 * An agentic tool-calling loop over NVIDIA's OpenAI-compatible chat completions
 * API (https://integrate.api.nvidia.com/v1/chat/completions) — the same
 * endpoint and model roster as the main TOM project's nvidia-router.js, which
 * lives next to this file for reference.
 *
 * One turn works like this:
 *   1. POST the conversation + function tools, streaming.
 *   2. Text deltas stream out as they arrive (that's what the voice starts on).
 *   3. When the model calls tools, run each one through the bridge's own
 *      handlers, append the results, and go again — up to maxSteps rounds.
 *   4. When it answers with no tool calls, the turn is done.
 *
 * Models are tried in order with failover, exactly like nvidia-router: a model
 * that errors (or refuses the tools) is skipped and the next one takes the
 * turn. TOM_MODEL_BASE_URL lets a test point the whole thing at a local stub.
 */

/**
 * Read at call time (not module load) so tests and harnesses can point the
 * bridge at a stub via the environment, exactly like nvidia-router.js does.
 */
const apiUrl = () =>
  process.env.TOM_MODEL_BASE_URL?.trim() ||
  'https://integrate.api.nvidia.com/v1/chat/completions'

/**
 * The failover roster, in order. Mirrors the main TOM project's
 * workspace/nvidia-router.js — keep the two in sync when the lineup changes.
 */
export const DEFAULT_MODELS = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'deepseek-ai/deepseek-v4-flash-0731',
  'moonshotai/kimi-k3',
  'z-ai/glm-5.3',
  'poolside/laguna-xs-2.1',
  'nvidia/nemotron-3-super-120b-a12b',
  'openai/gpt-oss-20b',
]

/** Message when a tool is withheld by the write gate. */
export const DENIED_MESSAGE =
  'Blocked: TOM is running in read-only mode and cannot take actions that ' +
  'change anything. Tell the user this action is unavailable until they ' +
  'enable write access on the machine.'

/**
 * Normalise a tool handler's MCP-style result into the parts an OpenAI tool
 * message can carry: text, plus image_url parts so the model can actually SEE
 * what look/watch/screenshot returned.
 */
function resultParts(result) {
  const parts = []
  for (const block of result?.content ?? []) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text) {
      parts.push({ type: 'text', text: block.text })
    } else if (block?.type === 'image' && typeof block.data === 'string' && block.data) {
      parts.push({
        type: 'image_url',
        image_url: {
          url: `data:${block.mimeType ?? 'image/jpeg'};base64,${block.data}`,
        },
      })
    }
  }
  if (!parts.length) parts.push({ type: 'text', text: result?.isError ? 'The tool failed.' : 'Done.' })
  return parts
}

/** Parse one SSE stream, driving callbacks for text and tool-call deltas. */
async function streamChat({ apiKey, body, signal, onText, onToolDelta }) {
  const res = await fetch(apiUrl(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let finishReason = null
  const calls = []

  const handleData = (data) => {
    if (data === '[DONE]') return true
    let json
    try {
      json = JSON.parse(data)
    } catch {
      return false
    }
    const delta = json?.choices?.[0]?.delta
    if (!delta) {
      if (json?.choices?.[0]?.finish_reason) finishReason = json.choices[0].finish_reason
      return false
    }
    if (typeof delta.content === 'string' && delta.content) onText(delta.content)
    for (const tc of delta.tool_calls ?? []) {
      const i = tc.index ?? 0
      calls[i] = calls[i] ?? { id: '', name: '', args: '' }
      if (tc.id) calls[i].id = tc.id
      if (tc.function?.name) calls[i].name = tc.function.name
      if (typeof tc.function?.arguments === 'string') calls[i].args += tc.function.arguments
    }
    return false
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx
    let finished = false
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line.startsWith('data:')) continue
      if (handleData(line.slice(5).trim())) {
        finished = true
        break
      }
    }
    if (finished) break
  }
  return { finishReason, calls: calls.filter((c) => c && c.name) }
}

/**
 * Run one full turn: stream, run tools, repeat until the model answers plainly.
 *
 * @param {object} opts
 * @param {string} opts.apiKey
 * @param {string[]} opts.models - tried in order, failover
 * @param {string} opts.systemPrompt
 * @param {object[]} opts.messages - conversation history, mutated in place
 * @param {object[]} opts.tools - OpenAI function tool definitions
 * @param {Map<string, Function>} opts.handlers - tool name -> async (args) => result
 * @param {(name: string) => boolean} opts.decide - the write gate
 * @param {AbortSignal} [opts.signal] - barge-in
 * @param {object} opts.events - { onText(delta), onToolStart(name, id), onDone(text), onError(message) }
 */
export async function agentTurn({
  apiKey,
  models,
  systemPrompt,
  messages,
  tools,
  handlers,
  decide,
  maxSteps = 24,
  maxTokens = 2000,
  signal,
  events,
}) {
  if (!apiKey) {
    events.onError('NVIDIA_API_KEY is not set. Add it to the environment and restart the bridge.')
    return
  }

  const list = models?.length ? models : DEFAULT_MODELS
  let lastError = null

  for (const model of list) {
    if (signal?.aborted) return // barge-in: end silently, the new turn owns the mic
    try {
      await runWithModel({
        apiKey, model, systemPrompt, messages, tools, handlers, decide,
        maxSteps, maxTokens, signal, events,
      })
      return // turn completed (or was aborted) — failover ends here
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') return
      lastError = err
      console.warn(`[tom] ${model}: ${err?.message ?? err}`)
      // fall through to the next model
    }
  }

  events.onError(
    `I could not reach any of the language models${lastError ? `: ${lastError.message}` : ''}.`,
  )
}

async function runWithModel({
  apiKey, model, systemPrompt, messages, tools, handlers, decide,
  maxSteps, maxTokens, signal, events,
}) {
  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) return

    let text = ''
    const { calls } = await streamChat({
      apiKey,
      signal,
      onText: (delta) => {
        text += delta
        events.onText(delta)
      },
      body: {
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        tools,
        tool_choice: 'auto',
        max_tokens: maxTokens,
        // Ask reasoning-capable models (e.g. nemotron) to skip emitting a
        // visible thinking trace. Unsupported models ignore this field.
        chat_template_kwargs: { thinking: false },
      },
    })

    if (signal?.aborted) return

    if (!calls.length) {
      events.onDone(text)
      return
    }

    // The model acted: record the call, run each tool, feed the results back.
    const assistantMsg = {
      role: 'assistant',
      content: text || null,
      tool_calls: calls.map((c) => ({
        id: c.id || `call_${step}_${Math.random().toString(36).slice(2, 8)}`,
        type: 'function',
        function: { name: c.name, arguments: c.args || '{}' },
      })),
    }
    messages.push(assistantMsg)

    for (let i = 0; i < calls.length; i++) {
      if (signal?.aborted) return
      const call = calls[i]
      const id = assistantMsg.tool_calls[i].id
      let args = {}
      try {
        args = JSON.parse(call.args || '{}')
      } catch {
        // fall through with {} — the handler reports the real problem
      }

      const handler = handlers.get(call.name)
      if (!handler) {
        messages.push({
          role: 'tool',
          tool_call_id: id,
          content: `Unknown tool "${call.name}". Do not call it again.`,
        })
        continue
      }

      if (!decide(call.name)) {
        console.log(`[tom] tool ${call.name} -> deny`)
        messages.push({ role: 'tool', tool_call_id: id, content: DENIED_MESSAGE })
        continue
      }

      console.log(`[tom] tool ${call.name} -> allow`)
      events.onToolStart(call.name, id)
      let result
      try {
        result = await handler(args)
      } catch (err) {
        result = {
          isError: true,
          content: [{ type: 'text', text: `The tool failed: ${err?.message ?? err}` }],
        }
      }
      const parts = resultParts(result)
      if (result?.isError && parts[0]?.type === 'text') {
        parts[0] = { type: 'text', text: `Error: ${parts[0].text}` }
      }
      messages.push({ role: 'tool', tool_call_id: id, content: parts })
    }
  }

  events.onError('The turn ran too long and was stopped.')
}
