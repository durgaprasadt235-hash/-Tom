import { useEffect, useState } from 'react'

export type SavedMessage = { id: string; role: 'user' | 'assistant'; content: string; timestamp: string; taskId: string; source: string; toolsUsed?: string[]; provider?: string; model?: string }
export type SavedConversation = { conversation: { id: string; title: string }; messages: SavedMessage[]; liveTask: { taskId: string; state: string; controls?: Record<string, boolean> } | null }
type Summary = { id: string; title: string; updatedAt: string; source: string; messageCount: number }
type AuditEvent = { seq: number; kind: string; at: string; taskId: string; data: unknown; hash: string }
async function get(path: string) {
  const response = await fetch(path, { cache: 'no-store' }); const value = await response.json()
  if (!response.ok) throw new Error(value.error || 'History unavailable')
  return value
}
export async function savedConversation(id: string): Promise<SavedConversation> { return get(`/api/conversations/${encodeURIComponent(id)}`) }
export default function ConversationHistory({ currentId, onContinue, onNew, onClose, onExport }: {
  currentId: string | null; onContinue: (conversation: SavedConversation) => void; onNew: () => void; onClose: () => void; onExport?: (id: string) => void
}) {
  const [list, setList] = useState<Summary[]>([])
  const [selected, setSelected] = useState<string | null>(currentId)
  const [detail, setDetail] = useState<SavedConversation | null>(null)
  const [events, setEvents] = useState<AuditEvent[]>([])
  const [before, setBefore] = useState<number | null>(null)
  const [integrity, setIntegrity] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let gone = false
    const refresh = () => get('/api/conversations').then(value => { if (!gone) setList(value.conversations) }).catch(e => { if (!gone) setError(e.message) })
    void refresh(); const timer = setInterval(() => void refresh(), 4000)
    return () => { gone = true; clearInterval(timer) }
  }, [])
  useEffect(() => {
    if (!selected) return
    let gone = false
    setError(''); setDetail(null); setEvents([]); setBefore(null)
    const refresh = () => Promise.all([savedConversation(selected), get(`/api/conversations/${encodeURIComponent(selected)}/audit`)]).then(([conversation, audit]) => {
      if (gone) return
      setDetail(conversation)
      setEvents(old => [...new Map([...old, ...audit.events].map(event => [event.seq, event])).values()].sort((a, b) => a.seq - b.seq))
      setBefore(old => old === null ? audit.nextBefore : audit.nextBefore === null ? old : Math.min(old, audit.nextBefore))
      setIntegrity(audit.integrity.valid)
    }).catch(e => { if (!gone) setError(e.message) })
    void refresh(); const timer = setInterval(() => void refresh(), 4000)
    return () => { gone = true; clearInterval(timer) }
  }, [selected])
  async function older() {
    if (!selected || !before) return
    try { const audit = await get(`/api/conversations/${encodeURIComponent(selected)}/audit?before=${before}`); setEvents(old => [...audit.events, ...old]); setBefore(audit.nextBefore) }
    catch (e) { setError(e instanceof Error ? e.message : 'History unavailable') }
  }
  return <aside className="conversation-history" aria-label="Conversation history and audit">
    <header><h2>History & audit</h2><button onClick={onClose}>Close history</button></header>
    <button onClick={onNew}>New conversation</button>
    {error ? <p role="alert">{error}</p> : null}
    <nav aria-label="Saved conversations">{list.length ? list.map(item => <button key={item.id} aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
      <strong>{item.title}</strong><small>{new Date(item.updatedAt).toLocaleString()} · {item.source} · {item.messageCount} messages</small>
    </button>) : <p>No saved conversations in this project.</p>}</nav>
    {detail ? <section>
      <h3>{detail.conversation.title}</h3>
      <button onClick={() => onContinue(detail)}>Continue this conversation</button>
      {onExport ? <button onClick={() => onExport(detail.conversation.id)}>Export JSON</button> : <a href={`/api/conversations/${encodeURIComponent(detail.conversation.id)}/export`} download>Export JSON</a>}
      {!detail.liveTask ? <p>Historical record. Old approvals cannot execute after a server restart.</p> : null}
      {detail.messages.map(message => <article key={message.id}>
        <strong>{message.role === 'user' ? 'You' : 'TOM'}</strong><time>{new Date(message.timestamp).toLocaleString()}</time>
        <p>{message.content}</p><small>{message.source} · Task {message.taskId}{message.provider ? ` · ${message.provider}` : ''}</small>
        {message.toolsUsed?.length ? <small>Tools: {message.toolsUsed.join(', ')}</small> : null}
      </article>)}
      <h3>Audit events</h3><p>{integrity === true ? 'Stored hash chain verified' : 'Integrity check failed'}</p>
      {before ? <button onClick={() => void older()}>Load older events</button> : null}
      {events.map(event => <details key={event.seq}><summary>#{event.seq} · {event.kind} · {new Date(event.at).toLocaleTimeString()}</summary>
        <small>Task {event.taskId || '—'} · {event.hash}</small><pre>{JSON.stringify(event.data, null, 2)}</pre>
      </details>)}
    </section> : null}
  </aside>
}
