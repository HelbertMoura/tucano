// The agents' voices: the service they come from (ElevenLabs, with the team's own key), on a page of the
// connectors' window, and the voice of one agent, on its own page. Read and saved through admin-only calls.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { L } from '../../../shared/lang'
import { CALL_MODELS, type AgentVoice, type SpeechState, type VoiceGender, type VoiceOption } from '../../../shared/speech'
import { call } from '../rpc'
import { getState, isTeam, navigate, openExternal, saveAgent, useStore, type Agent } from '../store'
import { confirmDialog } from './Dialogs'
import { Modal } from './Modal'
import { Section } from './Pages'
import { Select } from './Select'
import { AgentAvatar, Icon, UsageBar } from './ui'
import { errText } from './WhatsAppParts'

const SEARCH_MS = 350
const KEYS_AT = 'https://elevenlabs.io/app/developers/api-keys'

// Whether there is a voice service, read again whenever the core says it changed. null: not known yet.
export function useSpeech(): { state: SpeechState | null; error: string; set: (s: SpeechState) => void } {
  const rev = useStore((s) => s.speechRev)
  const [state, set] = useState<SpeechState | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let mine = true
    call('speechState').then(
      (s) => mine && (set(s), setError('')),
      (e: unknown) => mine && setError(errText(e))
    )
    return () => {
      mine = false
    }
  }, [rev])
  return { state, error, set }
}

// Two bars and a wave: a voice, drawn like the app's other icons.
export function VoiceIcon({ size = 18 }: { size?: number }): ReactNode {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <path d="M4 10v4M8 6.5v11M12 3.5v17M16 7.5v9M20 10v4" />
    </svg>
  )
}

// ---------- the service ----------

export function VoicesPage(): ReactNode {
  const { state, error, set } = useSpeech()
  if (error) return <p className="note note--error" role="alert">{error}</p>
  if (!state) return null
  return state.connected ? <Connected state={state} onState={set} /> : <Connect state={state} onConnected={set} />
}

function Connect({ state, onConnected }: { state: SpeechState; onConnected: (s: SpeechState) => void }): ReactNode {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      onConnected(await call('speechConnect', { key: key.trim() }))
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="vo">
      <div className="vo-head">
        <span className="vo-mark"><VoiceIcon size={24} /></span>
        <div>
          <h2>{L('ui.voices.giveThemAVoice')}</h2>
          <p className="muted">{L('ui.voices.whatItIsFor')}</p>
        </div>
      </div>
      {state.error && <p className="note note--error" role="alert">{state.error}</p>}
      <ol className="vo-steps">
        <li>
          {L('ui.voices.makeAKey')}{' '}
          <button type="button" className="link vo-link" onClick={() => openExternal(KEYS_AT)}>{L('ui.voices.openElevenLabs')}</button>
        </li>
        <li>{L('ui.voices.giveItAccess')}</li>
        <li>{L('ui.voices.pasteItHere')}</li>
      </ol>
      <form
        className="row vo-key"
        onSubmit={(e) => {
          e.preventDefault()
          if (key.trim() && !busy) void go()
        }}
      >
        <input className="grow" type="password" autoComplete="off" spellCheck={false} aria-label={L('ui.voices.elevenLabsKey')} placeholder="sk_…" value={key} onChange={(e) => setKey(e.target.value)} />
        <button type="submit" className="btn btn--primary" disabled={!key.trim() || busy}>
          {busy ? L('ui.voices.checking') : L('ui.voices.connect')}
        </button>
      </form>
      {error && <p className="note note--error" role="alert">{error}</p>}
      <p className="hint">{L('ui.voices.whoPays')}</p>
    </div>
  )
}

function Connected({ state, onState }: { state: SpeechState; onState: (s: SpeechState) => void }): ReactNode {
  const agents = useStore((s) => s.agents).filter((a) => isTeam(a) && !a.archived)
  const [picking, setPicking] = useState<Agent | null>(null)
  const [error, setError] = useState('')
  const give = async (agent: Agent, voice: AgentVoice | null): Promise<void> => {
    const s = getState()
    // Over the agent as it is now: what changed on it meanwhile stays.
    const now = s.agents.find((a) => a.id === agent.id) ?? agent
    await saveAgent(
      { ...now, voice: voice as AgentVoice | undefined },
      s.conversations.filter((c) => c.kind === 'channel' && c.members.includes(agent.id)).map((c) => c.id)
    )
  }
  const off = async (): Promise<void> => {
    const ok = await confirmDialog({ title: L('ui.voices.disconnectTitle'), body: L('ui.voices.disconnectBody'), confirm: L('ui.voices.disconnect'), danger: true })
    if (!ok) return
    setError('')
    await call('speechDisconnect').catch((e: unknown) => setError(errText(e)))
  }
  const think = async (model: string): Promise<void> => {
    setError('')
    onState({ ...state, model: model as SpeechState['model'] })
    await call('speechModel', { model }).then(onState, (e: unknown) => {
      onState(state)
      setError(errText(e))
    })
  }
  const sorted = [...agents.filter((a) => a.voice), ...agents.filter((a) => !a.voice)]
  return (
    <div className="vo">
      <div className="vo-head">
        <span className="vo-mark"><VoiceIcon size={24} /></span>
        <div className="grow">
          <h2>ElevenLabs</h2>
          {state.limit ? (
            <div className="vo-credits">
              <UsageBar used={state.used ?? 0} limit={state.limit} />
              <span className="muted small">{L('ui.voices.creditsUsed', { used: (state.used ?? 0).toLocaleString(), limit: state.limit.toLocaleString() })}</span>
            </div>
          ) : (
            <p className="muted">{L('ui.voices.connected')}</p>
          )}
        </div>
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => void off()}>{L('ui.voices.disconnect')}</button>
      </div>
      {(error || state.error) && <p className="note note--error" role="alert">{error || state.error}</p>}
      <section className="cx-sec">
        <h2>{L('ui.voices.whoSpeaks')}</h2>
        {sorted.map((a) => (
          <div key={a.id} className="cx-row">
            <AgentAvatar agent={a} size={36} still />
            <span className="cx-row__text">
              <strong>{a.name}</strong>
              <span>{a.voice ? L('ui.voices.itsVoice', { name: a.voice.name }) : L('ui.voices.onlyWrites')}</span>
            </span>
            <button type="button" className="cx-pill" aria-label={L('ui.voices.pickFor', { name: a.name })} onClick={() => setPicking(a)}>
              {a.voice ? L('ui.voices.change') : L('ui.voices.pick')}
            </button>
          </div>
        ))}
      </section>
      <section className="cx-sec">
        <h2>{L('ui.voices.onCalls')}</h2>
        <div className="lrow">
          <div className="lrow__label">
            <div className="lrow__name">{L('ui.voices.whoThinks')}</div>
            <div className="lrow__sub">{L('ui.voices.whoThinksWhy')}</div>
          </div>
          <div className="lrow__ctl">
            <Select aria-label={L('ui.voices.whoThinks')} value={state.model} onChange={(v) => v && v !== state.model && void think(v)} options={CALL_MODELS.map((m) => ({ value: m.id, label: m.name }))} />
          </div>
        </div>
        <p className="hint">{L('ui.voices.whatItReads')}</p>
      </section>
      {picking && <VoicePicker agent={picking} onPick={(v) => give(picking, v)} onClose={() => setPicking(null)} />}
    </div>
  )
}

// ---------- one agent's voice, on its page ----------

export function AgentVoiceSection({ agent, voice, onChange }: { agent: Agent; voice?: AgentVoice | null; onChange: (v: AgentVoice | null) => void }): ReactNode {
  const { state, error } = useSpeech()
  const [picking, setPicking] = useState(false)
  if (error || !state) return null
  const help = <p>{L('ui.voices.whatAVoiceDoes', { name: agent.name })}</p>
  return (
    <Section title={L('ui.voices.voice')} help={help}>
      <div className="lrow">
        <div className="lrow__label">
          <div className="lrow__name">{voice ? voice.name : L('ui.voices.noVoice')}</div>
          <div className="lrow__sub">{voice ? L('ui.voices.speaksInAudio') : state.connected ? L('ui.voices.onlyWritesName', { name: agent.name }) : L('ui.voices.connectFirst')}</div>
        </div>
        <div className="lrow__ctl">
          {voice && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => onChange(null)}>{L('ui.voices.takeOff')}</button>
          )}
          {state.connected ? (
            <button type="button" className="btn btn--sm" onClick={() => setPicking(true)}>{voice ? L('ui.voices.change') : L('ui.voices.pickAVoice')}</button>
          ) : (
            <button type="button" className="btn btn--sm" onClick={() => navigate({ kind: 'connectors', open: 'voices' })}>{L('ui.voices.connectElevenLabs')}</button>
          )}
        </div>
      </div>
      {picking && <VoicePicker agent={{ ...agent, ...(voice ? { voice } : {}) }} onPick={(v) => Promise.resolve(onChange(v))} onClose={() => setPicking(false)} />}
    </Section>
  )
}

// ---------- picking one ----------

type From = 'library' | 'account'

function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; label: string }[]; value: T; onChange: (id: T) => void }): ReactNode {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={value === o.id ? 'is-active' : ''} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  )
}

function VoicePicker({ agent, onPick, onClose }: { agent: Agent; onPick: (v: AgentVoice) => Promise<void>; onClose: () => void }): ReactNode {
  const [from, setFrom] = useState<From>('library')
  const [gender, setGender] = useState<VoiceGender | 'any'>('any')
  const [query, setQuery] = useState('')
  const [voices, setVoices] = useState<VoiceOption[] | null>(null)
  const [next, setNext] = useState(0) // the library's next page; 0: there is none
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const { playing, play, stop } = useSample(setError)
  const list = useRef<HTMLDivElement>(null)
  // The latest search wins: an earlier one may answer after it.
  const seq = useRef(0)
  const q = query.trim()
  const library = (page: number): Promise<{ voices: VoiceOption[]; more: boolean }> => call('speechLibrary', { ...(q ? { q } : {}), ...(gender === 'any' ? {} : { gender }), page })
  useEffect(() => {
    const mine = ++seq.current
    setError('')
    const t = setTimeout(
      () =>
        void (from === 'library' ? library(0) : call('speechVoices', q ? { q } : {}).then((found) => ({ voices: found, more: false }))).then(
          (r) => {
            if (mine !== seq.current) return
            setVoices(r.voices)
            setNext(r.more ? 1 : 0)
            setError('')
            list.current?.scrollTo({ top: 0 })
          },
          (e: unknown) => mine === seq.current && (setError(errText(e)), setVoices((v) => v ?? []))
        ),
      q ? SEARCH_MS : 0
    )
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, from, gender])
  const show = (f: From): void => {
    if (f === from) return
    stop()
    setVoices(null)
    setNext(0)
    setQuery('')
    setFrom(f)
  }
  const more = async (): Promise<void> => {
    const mine = seq.current
    setAdding(true)
    try {
      const r = await library(next)
      if (mine !== seq.current) return
      // The order moves while someone reads: one already on the list isn't shown twice.
      setVoices((had) => [...(had ?? []), ...r.voices.filter((v) => !had?.some((h) => h.id === v.id))])
      setNext(r.more ? next + 1 : 0)
    } catch (e) {
      if (mine === seq.current) setError(errText(e))
    } finally {
      setAdding(false)
    }
  }
  const pick = async (v: VoiceOption): Promise<void> => {
    setBusy(v.id)
    setError('')
    try {
      if (from === 'library') await call('speechTake', { id: v.id })
      await onPick({ id: v.id, name: v.name })
      onClose()
    } catch (e) {
      setError(errText(e))
      setBusy('')
    }
  }
  return (
    <Modal usage="agent_voice" title={L('ui.voices.voiceOf', { name: agent.name })} onClose={onClose} className="vo-modal">
      <div className="vo-from">
        <Choice<From> label={L('ui.voices.whereFrom')} value={from} onChange={show} options={[{ id: 'library', label: L('ui.voices.library') }, { id: 'account', label: L('ui.voices.inYourAccount') }]} />
        {from === 'library' && (
          <Choice<VoiceGender | 'any'> label={L('ui.voices.whichVoices')} value={gender} onChange={setGender} options={[{ id: 'any', label: L('ui.voices.all') }, { id: 'female', label: L('ui.voices.female') }, { id: 'male', label: L('ui.voices.male') }]} />
        )}
      </div>
      <label className="vo-find">
        <Icon name="search" size={15} />
        <input type="text" value={query} placeholder={from === 'library' ? L('ui.voices.searchLibrary') : L('ui.voices.searchVoices')} aria-label={L('ui.voices.searchVoices')} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {error && <p className="note note--error" role="alert">{error}</p>}
      <div className="vo-list" ref={list}>
        {voices === null && !error && <p className="muted small"><span className="spinner wa-inline-spinner" />{L('ui.voices.loading')}</p>}
        {voices?.length === 0 && !error && <p className="muted small">{from === 'library' ? L('ui.voices.noneInLibrary') : L('ui.voices.noneFound')}</p>}
        {voices?.map((v) => (
          <div key={v.id} className={`vo-voice ${agent.voice?.id === v.id ? 'is-on' : ''}`}>
            <button type="button" className="vo-play" disabled={!v.sample} aria-label={playing === v.id ? L('ui.voices.stopName', { name: v.name }) : L('ui.voices.hearName', { name: v.name })} onClick={() => play(v.id)}>
              <Icon name={playing === v.id ? 'stop' : 'play'} size={14} />
            </button>
            <span className="cx-row__text">
              <strong>{v.name}</strong>
              {v.about && <span>{v.about}</span>}
            </span>
            {agent.voice?.id === v.id ? (
              <span className="tag tag--ok"><Icon name="check" size={11} />{L('ui.voices.current')}</span>
            ) : (
              <button type="button" className="cx-pill" disabled={!!busy} onClick={() => void pick(v)}>{busy === v.id ? L('ui.voices.saving') : L('ui.voices.use')}</button>
            )}
          </div>
        ))}
        {next > 0 && (
          <button type="button" className="btn btn--sm btn--ghost vo-more" disabled={adding} onClick={() => void more()}>{adding ? L('ui.voices.loading') : L('ui.voices.seeMore')}</button>
        )}
      </div>
    </Modal>
  )
}

// One sample at a time: another one, or leaving, stops it.
function useSample(fail: (text: string) => void): { playing: string; play: (id: string) => void; stop: () => void } {
  const [playing, setPlaying] = useState('')
  const audio = useRef<HTMLAudioElement | null>(null)
  const wanted = useRef('')
  const stop = useCallback((): void => {
    wanted.current = ''
    audio.current?.pause()
    audio.current = null
    setPlaying('')
  }, [])
  useEffect(() => stop, [stop])
  const play = (id: string): void => {
    const again = wanted.current === id
    stop()
    if (again) return
    wanted.current = id
    setPlaying(id)
    call('speechSample', { id })
      .then((url) => {
        if (wanted.current !== id) return
        const a = new Audio(url)
        audio.current = a
        a.onended = () => wanted.current === id && stop()
        return a.play()
      })
      .catch((e: unknown) => {
        if (wanted.current !== id) return
        stop()
        fail(errText(e))
      })
  }
  return { playing, play, stop }
}
