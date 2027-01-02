// Voice calls on a number linked by QR. WhatsApp's side is the link program (native/whatsapp/calls.go), which
// hands over the sound of a call and plays what it is given; the voice, and what thinks while it talks, is the
// team's voice service (src/core/speech). Here: who answers, for how long, what it knows and may do during a call,
// and what comes of it. During a call an agent only talks, looks things up and takes notes: nothing is sent or
// changed. When it ends the agent reads what was said and does what was agreed, with its usual approvals.
import { randomUUID } from 'node:crypto'
import { L } from '../../shared/lang'
import { UserError } from '../../shared/errors'
import type { CallCard, CallLine } from '../../shared/calls'
import type { AgentVoice } from '../../shared/speech'
import { accessFor, answererOf, CALLS_OUT_PER_DAY, dayStart, isGroupChat, takesCalls, type WhatsAppChat, type WhatsAppMessage } from '../../shared/whatsapp'
import type { Speech, Talk } from '../speech'
import type { ToolSpec } from '../speech/elevenlabs'
import type { Runtime } from './agent'
import type { QrCallEvent, QrDriver } from './qr'
import type { NumberRow, WhatsAppStore } from './store'

const RING_OUT_MS = 45_000 // how long someone is rung before it counts as not answered
const MEDIA_MS = 20_000 // answered, and still no sound either way: it won't come
const DEAF_MS = 15_000 // talking, and nothing of the other side was ever heard: WhatsApp sends silence too, so that is a broken line
const OVER_MS = 15_000 // past the minutes allowed, this long for the last sentence
const RECENT = 12 // messages of the conversation an agent goes into a call knowing
const LINES_MAX = 400
const LINE_MAX = 1_000
const NOTES_MAX = 30
const LOOKUP_MAX = 4_000

// Who can be on a call: an agent with a voice.
export interface Caller {
  id: string
  name: string
  role: string
  instructions: string
  archived?: boolean
  voice?: AgentVoice
}

export interface CallsHost {
  store(): WhatsAppStore
  rt(id: string): Runtime
  live(id: string): boolean
  callers(): Caller[]
  speech?: Speech
  team(): string // the workspace's name
  lookUp?(agentId: string, query: string): string | undefined // the wiki, as that agent reads it; undefined: it has none
  // The call's line in the agent's conversation: written when it starts, and again as it goes.
  show(at: { numberId: string; numberName: string; chat: WhatsAppChat }, card: CallCard): void
  // It ended: the agent is told, to do what was agreed.
  after(at: { numberId: string; numberName: string; chat: WhatsAppChat }, card: CallCard): void
  failed(agentId: string, text: string): void // a call it should have answered and couldn't: its person hears why
  changed(): void
  fail(e: unknown): void
}

interface Live {
  call: string // the link program's id
  n: NumberRow
  chat: WhatsAppChat
  agent?: Caller // set once it is the agent's (answering, or calling)
  card?: CallCard
  talk?: Talk
  first?: string // outbound: what it says first, and why it calls
  reason?: string
  timers: Set<NodeJS.Timeout>
  say: Promise<unknown> // pieces of speech go in order
  spoke: number // raised when the person interrupts: pieces queued before are dropped
  heard: boolean
  answered: boolean
  talkedFrom?: number
  over: boolean
}

// What the voice can do during a call. Its names and arguments are English, like every tool of the app.
export const callTools = (): ToolSpec[] => [
  { name: 'take_note', description: L('core.whatsapp.calls.takeNoteTool'), args: { note: L('core.whatsapp.calls.takeNoteArg') } },
  { name: 'look_up', description: L('core.whatsapp.calls.lookUpTool'), args: { query: L('core.whatsapp.calls.lookUpArg') } }
]

const oneLine = (s: string, max = 80): string => s.replace(/\s+/g, ' ').trim().slice(0, max)
// The voice service reads {{x}} as a variable of its own: no two braces in a row reach it.
const plain = (s: string): string => s.replace(/\{(?=\{)/g, '{​')

export function callPrompt(p: { agent: Caller; team: string; who: string; phone?: string; numberName: string; minutes: number; reason?: string; wiki: boolean; recent: readonly WhatsAppMessage[] }): string {
  const who = oneLine(p.who)
  const lines = [
    L('core.whatsapp.calls.youAre', { name: p.agent.name, hasRole: !!p.agent.role, role: p.agent.role, team: p.team, number: oneLine(p.numberName) }),
    p.reason ? L('core.whatsapp.calls.youCalled', { who, reason: p.reason }) : L('core.whatsapp.calls.theyCalled', { who }),
    '',
    L('core.whatsapp.calls.yourInstructions'),
    p.agent.instructions.trim(),
    '',
    L('core.whatsapp.calls.howToTalk', { minutes: p.minutes }),
    p.wiki ? L('core.whatsapp.calls.canLookUp') : L('core.whatsapp.calls.cantLookUp')
  ]
  if (p.reason) lines.push(L('core.whatsapp.calls.sayWhyFirst'))
  const recent = p.recent.filter((m) => !m.deleted && m.text.trim())
  if (recent.length) lines.push('', L('core.whatsapp.calls.recentMessages'), ...recent.map((m) => `- ${m.fromMe ? L('core.whatsapp.calls.us') : who}: ${oneLine(m.text, 300)}`))
  return plain(lines.join('\n'))
}

export const greeting = (agent: Pick<Caller, 'name'>): string => L('core.whatsapp.calls.greeting', { name: agent.name })

export class Calls {
  private live = new Map<string, Live>() // by the link program's id

  constructor(private h: CallsHost) {}

  // The app is closing: a call in progress ends here, and no agent is woken for it.
  clear(): void {
    for (const c of [...this.live.values()]) this.finish(c, { state: c.talkedFrom ? 'done' : 'unanswered' }, false)
  }

  // A number that left, or whose link was swapped: its calls are over.
  drop(numberId: string): void {
    for (const c of [...this.live.values()]) if (c.n.id === numberId) this.finish(c, { state: c.talkedFrom ? 'done' : 'unanswered' })
  }

  private later(c: Live, ms: number, fn: () => void): void {
    const t = setTimeout(() => {
      c.timers.delete(t)
      if (!c.over) fn()
    }, ms)
    t.unref()
    c.timers.add(t)
  }

  private busy(numberId: string, but?: Live): boolean {
    return [...this.live.values()].some((c) => c !== but && c.n.id === numberId && !!c.agent)
  }

  // Minutes agents talked on a number today, rounded up, the call in progress included.
  minutesToday(numberId: string): number {
    const since = dayStart(Date.now())
    const now = [...this.live.values()].filter((c) => c.n.id === numberId && c.talkedFrom).reduce((s, c) => s + (Date.now() - c.talkedFrom!) / 1000, 0)
    return Math.ceil((this.h.store().callSecondsToday(numberId, since) + now) / 60)
  }

  // Why no agent takes a call in this conversation now, or the agent that does.
  private who(n: NumberRow, chat: string, out: boolean, me?: Live): Caller | { why: string } {
    const live = new Map(this.h.callers().filter((a) => !a.archived).map((a) => [a.id, a]))
    const access = this.h.store().access(n.id).filter((a) => live.has(a.agentId))
    const id = isGroupChat(chat) ? undefined : answererOf(access, chat)
    const agent = id ? live.get(id) : undefined
    const on = out ? n.settings.callOut : n.settings.callAnswer
    if (!on || !agent || accessFor(access, agent.id, chat)?.level !== 'reply') return { why: L('core.whatsapp.calls.callsAreOff', { number: n.name }) }
    if (!agent.voice) return { why: L('core.whatsapp.calls.noVoice', { name: agent.name }) }
    if (!this.h.speech?.connected) return { why: L('core.speech.notConnected') }
    if ((this.h.rt(n.id).paused.get(chat) ?? 0) > Date.now()) return { why: L('core.whatsapp.calls.ownerIsThere') }
    if (this.busy(n.id, me)) return { why: L('core.whatsapp.calls.alreadyOnACall', { number: n.name }) }
    if (this.minutesToday(n.id) >= n.settings.callDayMinutes) return { why: L('core.whatsapp.calls.dayIsFull', { number: n.name, minutes: n.settings.callDayMinutes }) }
    return agent
  }

  // ---------- what the link program says ----------

  event(numberId: string, e: QrCallEvent): void {
    try {
      if (!this.h.live(numberId)) return
      if (e.event === 'call') return this.rings(numberId, e)
      const c = this.live.get(e.call)
      if (!c || c.over) return
      if (e.event === 'call_audio') {
        c.heard = true
        c.talk?.hear(Buffer.from(e.pcm, 'base64'))
      } else if (e.state === 'active') this.active(c)
      else if (e.state === 'ended') this.finish(c, { state: c.talkedFrom ? 'done' : 'unanswered' })
    } catch (err) {
      this.h.fail(err)
    }
  }

  // Someone calls. The phone rings a while first: the owner may want to pick up, and then it is theirs.
  private rings(numberId: string, e: Extract<QrCallEvent, { event: 'call' }>): void {
    const n = this.h.store().number(numberId)
    if (!n || isGroupChat(e.chat)) return
    this.h.store().upsertChat(numberId, { id: e.chat, ...(e.phone ? { phone: e.phone } : {}), lastAt: e.at, inboundAt: e.at })
    const chat = this.h.store().chat(numberId, e.chat)!
    const c: Live = { call: e.call, n, chat, timers: new Set(), say: Promise.resolve(), spoke: 0, heard: false, answered: false, over: false }
    this.live.set(e.call, c)
    this.later(c, n.settings.callRing * 1000, () => void this.pickUp(c).catch((err: unknown) => this.h.fail(err)))
    this.later(c, 120_000, () => c.agent || this.finish(c, { state: 'unanswered' })) // its end was never heard
  }

  private driver(n: NumberRow): QrDriver {
    const r = this.h.rt(n.id)
    if (!r.driver || r.view.status !== 'connected') throw new UserError(L('core.whatsapp.extras.thatNumberIsntConnectedTo'))
    return r.driver
  }

  // The voice is ready before the call is answered: when it can't be (no credits, no network), the phone goes on
  // ringing as if no agent were there, and its person hears why.
  private async pickUp(c: Live): Promise<void> {
    c.n = this.h.store().number(c.n.id) ?? c.n
    const agent = this.who(c.n, c.chat.id, false, c)
    if ('why' in agent) return
    c.agent = agent
    try {
      await this.open(c, greeting(agent))
    } catch (e) {
      c.agent = undefined
      if (!(e instanceof UserError)) this.h.fail(e)
      if (!c.over) this.h.failed(agent.id, L('core.whatsapp.calls.couldntAnswer', { who: c.chat.name, why: e instanceof UserError ? e.message : L('core.whatsapp.calls.somethingWrong') }))
      return
    }
    if (c.over) return
    c.card = this.card(c, 'in', 'live')
    try {
      await this.driver(c.n).callAnswer(c.call)
    } catch (e) {
      this.h.fail(e)
      return this.finish(c, { state: 'failed', error: L('core.whatsapp.calls.whatsappDidntConnect') })
    }
    c.answered = true
    this.h.show(this.at(c), c.card)
    this.later(c, MEDIA_MS, () => c.talkedFrom || this.hangUp(c, { state: 'failed', error: L('core.whatsapp.calls.whatsappDidntConnect') }))
  }

  private card(c: Live, direction: CallCard['direction'], state: CallCard['state']): CallCard {
    return { id: randomUUID(), direction, agentId: c.agent!.id, name: c.chat.name, state, at: Date.now(), lines: [], notes: [] }
  }

  private at(c: Live): { numberId: string; numberName: string; chat: WhatsAppChat } {
    return { numberId: c.n.id, numberName: c.n.name, chat: c.chat }
  }

  // Sound goes both ways from here on.
  private active(c: Live): void {
    if (c.talkedFrom || !c.agent) return
    c.talkedFrom = Date.now()
    this.later(c, DEAF_MS, () => c.heard || this.hangUp(c, { state: 'failed', error: L('core.whatsapp.calls.heardNothing') }))
    this.later(c, c.n.settings.callMinutes * 60_000 + OVER_MS, () => this.hangUp(c, { state: 'done' }))
    if (c.card) {
      c.card = { ...c.card, state: 'live', at: c.talkedFrom }
      this.h.show(this.at(c), c.card)
    }
    if (!c.talk) void this.open(c, c.first ?? greeting(c.agent)).catch((e: unknown) => {
      if (!(e instanceof UserError)) this.h.fail(e)
      this.hangUp(c, { state: 'failed', error: e instanceof UserError ? e.message : L('core.whatsapp.calls.somethingWrong') })
    })
  }

  // ---------- the voice ----------

  private async open(c: Live, first: string): Promise<void> {
    const { agent, n, chat } = c
    const speech = this.h.speech
    if (!agent?.voice || !speech) throw new UserError(L('core.speech.notConnected'))
    const wiki = n.settings.callWiki && !!this.h.lookUp
    const recent = this.h.store().messages(n.id, chat.id, RECENT)
    const prompt = callPrompt({ agent, team: this.h.team(), who: chat.name, ...(chat.phone ? { phone: chat.phone } : {}), numberName: n.name, minutes: n.settings.callMinutes, ...(c.reason ? { reason: c.reason } : {}), wiki, recent })
    const talk = await speech.talk(
      { prompt, first: plain(first), voice: agent.voice.id, maxSeconds: n.settings.callMinutes * 60 },
      {
        audio: (pcm) => this.say(c, pcm),
        hush: () => {
          c.spoke++
          if (!c.over) void this.driverOr(c)?.callHush(c.call).catch(() => undefined)
        },
        said: (who, text) => this.line(c, { who, text }),
        corrected: (was, now) => this.correct(c, was, now),
        tool: (name, args) => Promise.resolve(this.tool(c, name, args)),
        // The voice said goodbye: the call ends once its last words were heard. A line that fell ends it now.
        ended: (error) => this.hangUp(c, error ? { state: c.talkedFrom && c.card?.lines.length ? 'done' : 'failed', error } : { state: 'done' }, !error)
      }
    )
    if (c.over) return talk.close()
    c.talk = talk
  }

  private driverOr(c: Live): QrDriver | undefined {
    try {
      return this.driver(c.n)
    } catch {
      return undefined
    }
  }

  private say(c: Live, pcm: Buffer): void {
    const turn = c.spoke
    c.say = c.say
      .then(() => (c.over || turn !== c.spoke ? undefined : this.driverOr(c)?.callSay(c.call, pcm)))
      .catch(() => undefined) // the call is ending: its state says so
  }

  private line(c: Live, l: CallLine): void {
    if (c.over || !c.card || c.card.lines.length >= LINES_MAX) return
    c.card = { ...c.card, lines: [...c.card.lines, { who: l.who, text: l.text.slice(0, LINE_MAX) }] }
    this.h.show(this.at(c), c.card)
  }

  // Cut in the middle of a sentence: only what was heard stays written.
  private correct(c: Live, was: string, now: string): void {
    const lines = c.card?.lines
    const i = lines?.findLastIndex((l) => l.who === 'agent' && l.text === was.slice(0, LINE_MAX)) ?? -1
    if (!c.card || !lines || i < 0) return
    c.card = { ...c.card, lines: now ? lines.map((l, k) => (k === i ? { ...l, text: now.slice(0, LINE_MAX) } : l)) : lines.filter((_, k) => k !== i) }
    this.h.show(this.at(c), c.card)
  }

  private tool(c: Live, name: string, args: Record<string, unknown>): string {
    const text = (k: string): string => (typeof args[k] === 'string' ? (args[k] as string).trim() : '')
    if (name === 'take_note') {
      const note = oneLine(text('note'), 400)
      if (note && c.card && c.card.notes.length < NOTES_MAX) {
        c.card = { ...c.card, notes: [...c.card.notes, note] }
        this.h.show(this.at(c), c.card)
      }
      return L('core.whatsapp.calls.noted')
    }
    if (name === 'look_up' && c.agent && c.n.settings.callWiki) {
      const found = this.h.lookUp?.(c.agent.id, text('query'))
      if (found?.trim()) return plain(found.slice(0, LOOKUP_MAX))
    }
    return L('core.whatsapp.calls.foundNothing')
  }

  // ---------- the end ----------

  private hangUp(c: Live, end: Pick<CallCard, 'state' | 'error'>, drain = false): void {
    if (c.over) return
    const driver = this.driverOr(c)
    const call = c.call
    const last = c.say
    if (drain) {
      // Its last words are still being handed over and played: the program hangs up after them, and says it ended.
      void last.then(() => driver?.callHangup(call, true)).catch(() => undefined).then(() => this.finish(c, end))
      return
    }
    this.finish(c, end)
    void driver?.callHangup(call, false).catch(() => undefined) // over on the other side already
  }

  private finish(c: Live, end: Pick<CallCard, 'state' | 'error'>, tell = true): void {
    if (c.over) return
    c.over = true
    for (const t of c.timers) clearTimeout(t)
    c.timers.clear()
    this.live.delete(c.call)
    c.talk?.close()
    const seconds = c.talkedFrom ? Math.round((Date.now() - c.talkedFrom) / 1000) : 0
    if (!c.card || (c.card.direction === 'in' && !c.answered && end.state !== 'failed')) return // it was the phone's, not the agent's
    c.card = { ...c.card, state: end.state, seconds, ...(end.error ? { error: end.error } : {}) }
    try {
      this.h.store().addCall(c.n.id, { id: c.card.id, chat: c.chat.id, agentId: c.card.agentId, out: c.card.direction === 'out', at: c.card.at, seconds })
      this.h.show(this.at(c), c.card)
      if (!tell) return
      // An answered call where nobody said a word needs no one's attention.
      if (c.card.direction === 'out' || c.card.state === 'failed' || c.card.notes.length || c.card.lines.some((l) => l.who === 'person')) this.h.after(this.at(c), c.card)
    } catch (e) {
      this.h.fail(e)
    }
    this.h.changed()
  }

  // ---------- calling someone ----------

  // Why this agent can't call there now, in words; undefined: it can.
  refusal(n: NumberRow, agentId: string, chat: string): string | undefined {
    if (n.kind === 'cloud') return L('core.whatsapp.calls.onlyQr')
    const who = this.who(n, chat, true)
    if ('why' in who) return who.why
    if (who.id !== agentId) return L('core.whatsapp.calls.someoneElseAnswers', { name: who.name })
    if (this.h.store().callsOutToday(n.id, dayStart(Date.now())) >= CALLS_OUT_PER_DAY) return L('core.whatsapp.calls.tooManyToday', { number: n.name, max: CALLS_OUT_PER_DAY })
    return undefined
  }

  // Places a call a person approved. Resolves once it rings there; how it went is the call's line, and the agent is told.
  async place(n: NumberRow, agentId: string, chat: WhatsAppChat, ask: { reason: string; first?: string }): Promise<void> {
    const no = this.refusal(n, agentId, chat.id)
    if (no) throw new UserError(no)
    const agent = this.h.callers().find((a) => a.id === agentId)!
    await this.h.speech!.ready()
    const call = await this.driver(n).callPlace(chat.id)
    const c: Live = { call, n, chat, agent, reason: ask.reason, first: ask.first || L('core.whatsapp.calls.greetingOut', { who: oneLine(chat.name), name: agent.name }), timers: new Set(), say: Promise.resolve(), spoke: 0, heard: false, answered: true, over: false }
    this.live.set(call, c)
    c.card = this.card(c, 'out', 'calling')
    this.h.show(this.at(c), c.card)
    this.later(c, RING_OUT_MS, () => c.talkedFrom || this.hangUp(c, { state: 'unanswered' }))
    this.h.changed()
  }

  // Whether an agent has someone it may call: the tool is there only then.
  mayCall(agentId: string): boolean {
    if (!this.h.speech?.connected || !this.h.callers().find((a) => a.id === agentId)?.voice) return false
    return this.h.store().numbers().some((n) => n.settings.callOut && takesCalls(n.settings) && this.h.store().access(n.id).some((a) => a.agentId === agentId && a.level === 'reply' && !isGroupChat(a.chat)))
  }
}

// The call as the agent reads it afterwards.
export function callAsText(card: CallCard, agentName: string): string {
  const lines = card.lines.map((l) => `${l.who === 'agent' ? agentName : card.name}: ${l.text}`)
  return lines.length ? lines.join('\n') : L('core.whatsapp.calls.nothingSaid')
}
