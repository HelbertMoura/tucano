// Calls, on a WhatsApp number's screen (who answers, for how long) and in the conversation of the agent that was
// on one (the line while it goes, then what was said).
import { useEffect, useState, type ReactNode } from 'react'
import { L } from '../../../shared/lang'
import { callLength, callOver, type CallCard } from '../../../shared/calls'
import { answererOf, ALL_CHATS, CALL_LIMITS, isGroupChat, type WhatsAppNumber, type WhatsAppSettings } from '../../../shared/whatsapp'
import type { Message } from '../../../shared/types'
import { agentById, navigate, useStore, type Agent } from '../store'
import { Card, Toggle } from './Pages'
import { DigitsField, LimitRow } from './WhatsAppParts'
import { useSpeech } from './Voices'
import { time } from './ui'

// Who takes this number's calls: whoever answers its conversations.
function answerers(n: WhatsAppNumber, agents: Agent[]): Agent[] {
  const ids = new Set([ALL_CHATS, ...n.access.map((a) => a.chat)].filter((c) => !isGroupChat(c)).flatMap((c) => answererOf(n.access, c) ?? []))
  return agents.filter((a) => ids.has(a.id))
}

export function CallsCard({ n, agents, onSettings }: { n: WhatsAppNumber; agents: Agent[]; onSettings: (patch: Partial<WhatsAppSettings>) => WhatsAppSettings }): ReactNode {
  const { state } = useSpeech()
  const s = n.settings
  const on = s.callAnswer || s.callOut
  const who = answerers(n, agents)
  const mute = who.filter((a) => !a.voice)
  const voices = (): void => navigate({ kind: 'connectors', open: 'voices' })
  if (!state) return null
  if (!state.connected && !on)
    return (
      <Card title={L('ui.calls.calls')} lead={L('ui.calls.needsAVoice')}>
        <button type="button" className="btn btn--sm" onClick={voices}>{L('ui.voices.connectElevenLabs')}</button>
      </Card>
    )
  const row = (id: string, name: ReactNode, about: ReactNode, control: ReactNode): ReactNode => (
    <div className="key-row" role="group" aria-labelledby={`wa-${id}`}>
      <div className="grow">
        <strong id={`wa-${id}`}>{name}</strong>
        <p className="muted small">{about}</p>
      </div>
      {control}
    </div>
  )
  return (
    <Card title={L('ui.calls.calls')} lead={L('ui.calls.lead')} action={<span className="tag">{L('ui.calls.experimental')}</span>}>
      {(!state.connected || mute.length > 0 || who.length === 0) && (
        <p className="note">
          {!state.connected ? L('ui.calls.serviceOff') : who.length === 0 ? L('ui.calls.noOneAnswers') : L('ui.calls.hasNoVoice', { names: mute.map((a) => a.name).join(', '), n: mute.length })}{' '}
          {(!state.connected || mute.length > 0) && <button type="button" className="link" onClick={voices}>{L('ui.calls.openVoices')}</button>}
        </p>
      )}
      <div className="wa-toggles">
        {row('call-in', L('ui.calls.answers'), L('ui.calls.answersAbout'), <Toggle label={L('ui.calls.answers')} on={s.callAnswer} onChange={(v) => onSettings({ callAnswer: v })} />)}
        {s.callAnswer && row('call-ring', L('ui.calls.ringsFirst'), L('ui.calls.ringsFirstAbout'), <DigitsField label={L('ui.calls.ringsFirst')} value={s.callRing} onCommit={(v) => onSettings({ callRing: v }).callRing} />)}
        {row('call-out', L('ui.calls.callsOut'), L('ui.calls.callsOutAbout'), <Toggle label={L('ui.calls.callsOut')} on={s.callOut} onChange={(v) => onSettings({ callOut: v })} />)}
        {on && row('call-wiki', L('ui.calls.looksUp'), s.callWiki ? L('ui.calls.looksUpOn') : L('ui.calls.looksUpOff'), <Toggle label={L('ui.calls.looksUp')} on={s.callWiki} onChange={(v) => onSettings({ callWiki: v })} />)}
      </div>
      {on && (
        <div className="wa-quotas">
          <LimitRow label={L('ui.calls.minutesPerCall')} value={s.callMinutes} onCommit={(v) => onSettings({ callMinutes: v }).callMinutes} caption={L('ui.calls.atMost', { max: CALL_LIMITS.minutesMax })} />
          <LimitRow label={L('ui.calls.minutesPerDay')} value={s.callDayMinutes} onCommit={(v) => onSettings({ callDayMinutes: v }).callDayMinutes} used={n.callMinutesToday} caption={L('ui.calls.todayOf', { used: n.callMinutesToday, limit: s.callDayMinutes })} />
        </div>
      )}
      <p className="hint">{L('ui.calls.whatItCosts')}</p>
    </Card>
  )
}

// ---------- in the conversation ----------

// The app's "phone" is a mobile; a call is a handset.
const Handset = (): ReactNode => (
  <svg className="icon" width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M21 16.5v3a2 2 0 0 1-2.2 2A18.5 18.5 0 0 1 2.5 5.2 2 2 0 0 1 4.5 3h3a1.5 1.5 0 0 1 1.5 1.3c.1 1 .4 1.900.7 2.800a1.500 1.500 0 0 1-.3 1.600L8.100 10a15 15 0 0 0 5.900 5.900l1.300-1.300a1.500 1.500 0 0 1 1.600-.3c.9.3 1.800.6 2.800.7A1.500 1.500 0 0 1 21 16.500z" />
  </svg>
)

// A call whose app closed in the middle never got its end written: past any call's limit, it is over.
const STALE_MS = (CALL_LIMITS.minutesMax + 5) * 60_000

export function CallLineCard({ message, card }: { message: Message; card: CallCard }): ReactNode {
  const agent = useStore((s) => agentById(s, card.agentId))
  const going = !callOver(card) && Date.now() - card.at < STALE_MS
  const [, tick] = useState(0)
  useEffect(() => {
    if (!going) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [going])
  const lines = card.lines ?? []
  const notes = card.notes ?? []
  const who = card.name
  const name = agent?.name ?? L('ui.calls.theAgent')
  const title = going
    ? card.state === 'calling' ? L('ui.calls.calling', { who }) : L('ui.calls.talkingTo', { name, who })
    : card.state === 'unanswered' ? L('ui.calls.didntAnswer', { who })
    : card.state === 'failed' ? L('ui.calls.fell', { who })
    : card.direction === 'out' ? L('ui.calls.calledWho', { name, who }) : L('ui.calls.tookCallFrom', { name, who })
  const length = going ? (card.state === 'live' ? callLength((Date.now() - card.at) / 1000) : '') : card.seconds ? callLength(card.seconds) : ''
  const last = lines.at(-1)
  const said = (l: (typeof lines)[number], i: number): ReactNode => (
    <p key={i} className={`call-said call-said--${l.who}`}>
      <b>{l.who === 'agent' ? name : who}</b> {l.text}
    </p>
  )
  return (
    <div className={`call-card ${going ? 'is-live' : ''} ${card.state === 'failed' ? 'is-failed' : ''}`} data-id={message.id}>
      <div className="call-card__head">
        <span className="call-card__icon"><Handset /></span>
        <strong className="grow">{title}</strong>
        {length && <span className="num muted small">{length}</span>}
        <span className="muted small">{time(message.at)}</span>
      </div>
      {card.error && <p className="call-card__error small">{card.error}</p>}
      {going && last && <div className="call-card__now">{said(last, lines.length)}</div>}
      {notes.length > 0 && (
        <div className="call-card__notes">
          <span className="muted small">{L('ui.calls.agreed')}</span>
          <ul>{notes.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>
      )}
      {!going && lines.length > 0 && (
        <details className="call-card__said">
          <summary>{L('ui.calls.whatWasSaid')}</summary>
          {lines.map(said)}
        </details>
      )}
    </div>
  )
}
