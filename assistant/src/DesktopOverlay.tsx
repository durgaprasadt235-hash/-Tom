import { useEffect, useState } from 'react'
import { Scene } from './scene/Scene'
import { Hud } from './ui/Hud'
import ConversationHistory from './ConversationHistory'
import { useStore, type Phase } from './store'

type Snapshot = { state: string; question: string; answer: string; project: string; status: string; turn: number; visible: boolean; notice?: string; level?: number; conversationId?: string; paused?: boolean; muted?: boolean; task?: {taskId?: string; state?: string; controls?: Record<string, boolean>} }
type NativeWindow = Window & { __TOM_DESKTOP__?: boolean; webkit?: { messageHandlers?: { tomDesktop?: { postMessage: (value: unknown) => void } } } }
export function nativeCommand(action: string, text?: string) {
  (window as NativeWindow).webkit?.messageHandlers?.tomDesktop?.postMessage({ action, text })
}
const phases: Record<string, Phase> = { idle: 'dormant', wake: 'waking', listen: 'listening', think: 'thinking', speak: 'speaking', happy: 'dormant', error: 'dormant', sleep: 'dormant' }

// Native owns wake detection, microphone, speech, task IDs and approvals.
// This surface only renders that authoritative lifecycle and forwards controls.
export default function DesktopOverlay() {
  const [draft, setDraft] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  useEffect(() => {
    document.body.classList.add('native-desktop')
    const receive = (event: Event) => {
      const next = (event as CustomEvent<Snapshot>).detail
      if (!next || !phases[next.state]) return
      setSnapshot(next)
      useStore.setState({
        phase: phases[next.state], connected: [next.project || 'Connecting to TOM'],
        error: next.state === 'error' ? next.status : null,
        level: next.level || 0,
        turns: [
          ...(next.question ? [{ id: `${next.turn}-you`, role: 'user' as const, text: next.question }] : []),
          ...(next.answer ? [{ id: `${next.turn}-tom`, role: 'tom' as const, text: next.answer }] : []),
        ],
      })
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setShowHistory(false); nativeCommand('hide') } }
    window.addEventListener('tom-native-state', receive)
    window.addEventListener('keydown', escape)
    nativeCommand('ready')
    return () => { document.body.classList.remove('native-desktop'); window.removeEventListener('tom-native-state', receive); window.removeEventListener('keydown', escape) }
  }, [])
  if (!snapshot?.visible) return null
  const busy = snapshot?.state === 'think'
  return <>
    <Scene />
    <Hud desktop />
    <div className="desktop-controls" aria-label="Desktop TOM controls">
      <button onClick={() => nativeCommand('openWorkspace')}>Connected workspace</button>
      <button onClick={() => nativeCommand('listen')}>Listen now</button>
      <button onClick={() => nativeCommand('pauseMic')}>{snapshot.paused ? 'Resume mic' : 'Pause mic'}</button>
      <button onClick={() => nativeCommand('mute')}>{snapshot.muted ? 'Unmute' : 'Mute voice'}</button>
      <button disabled={!snapshot.task?.controls?.canPause} onClick={() => nativeCommand('pauseTask')}>Pause task</button>
      <button disabled={!snapshot.task?.controls?.canResume} onClick={() => nativeCommand('resumeTask')}>Resume task</button>
      <button onClick={() => { nativeCommand('historyOpen'); setShowHistory(true) }}>History & audit</button>
      <button onClick={() => { setShowHistory(false); nativeCommand('newConversation') }}>New chat</button>
      <button onClick={() => nativeCommand('enableVoice')}>Enable voice</button>
      <button onClick={() => { setShowHistory(false); nativeCommand('stop') }}>Stop</button>
      <button onClick={() => { setShowHistory(false); nativeCommand('hide') }}>Close · Esc</button>
    </div>
    {showHistory ? <ConversationHistory currentId={snapshot.conversationId || null}
      onClose={() => { setShowHistory(false); nativeCommand('historyClose') }}
      onNew={() => { setShowHistory(false); nativeCommand('newConversation') }}
      onContinue={selected => { setShowHistory(false); nativeCommand('continueConversation', selected.conversation.id) }}
      onExport={id => nativeCommand('exportConversation', id)} /> : null}
    {snapshot?.notice ? <p className="desktop-notice" role="alert">{snapshot.notice}</p> : null}
    <div className="desktop-connection" role="status">{snapshot?.project || 'Connecting to TOM'} · {snapshot?.status || 'Loading desktop assistant…'}</div>
    <form className="command-input" onSubmit={event => {
      event.preventDefault(); const text = draft.trim(); if (!text) return
      nativeCommand('ask', text); setDraft('')
    }}>
      <label htmlFor="desktop-command">Message TOM</label>
      <input id="desktop-command" value={draft} onChange={event => setDraft(event.target.value)} placeholder="Ask TOM…" autoComplete="off" />
      <button type="submit" disabled={!draft.trim() || busy}>Send</button>
    </form>
  </>
}

export const isNativeDesktop = () => (window as NativeWindow).__TOM_DESKTOP__ === true
