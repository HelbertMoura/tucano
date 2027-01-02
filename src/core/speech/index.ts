// The team's voice service: its key (sealed with the app's secrets), the voices an agent can take, and what the
// rest of the app asks of it: words as an audio message, and a live conversation for a call.
import { createHash } from 'node:crypto'
import { L, lang, PSEUDO } from '../../shared/lang'
import { UserError } from '../../shared/errors'
import { callModel, type CallModel, type SpeechState, type VoiceGender, type VoiceLibrary, type VoiceOption } from '../../shared/speech'
import type { Secrets } from '../secrets'
import { ElevenLabs, SpeechRefusal, type Attendant, type Found, type SocketFactory, type Talk, type TalkAsk, type TalkHooks, type ToolSpec } from './elevenlabs'

export type { Talk, TalkHooks } from './elevenlabs'

const KEY = 'speech:elevenlabs'

interface Saved {
  key: string
  model?: CallModel // what thinks during a call, when it isn't the usual one
  attendant?: Attendant & { made: string } // `made`: a hash of what it was made with; another one, and it is made again
}

export interface SpeechDeps {
  secrets: Pick<Secrets, 'getJson' | 'setJson' | 'set'>
  changed(): void
  tools(): ToolSpec[] // what the attendant can do during a call (src/core/whatsapp/calls.ts)
  fetch?: typeof fetch
  socket?: SocketFactory
}

// What is spoken: the workspace's language (the pseudo-language of a layout test is English underneath).
export const callLanguage = (): string => (lang() === PSEUDO ? 'en' : lang())

export class Speech {
  private saved?: Saved
  private opened = false
  private error?: string
  private previews = new Map<string, string>() // voice → its sample's address, from the last lists read
  private making?: Promise<Attendant>

  constructor(private deps: SpeechDeps) {}

  private service(key = this.saved?.key): ElevenLabs {
    if (!key) throw new UserError(L('core.speech.notConnected'))
    return new ElevenLabs(key, { ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}), ...(this.deps.socket ? { socket: this.deps.socket } : {}) })
  }

  // Reads the key once; one that can't be opened is the same as none, and says so.
  async open(): Promise<void> {
    if (this.opened) return
    this.opened = true
    try {
      const s = await this.deps.secrets.getJson<Saved>(KEY)
      if (s?.key) this.saved = s
    } catch {
      this.error = L('core.speech.keyUnreadable')
    }
  }

  get connected(): boolean {
    return !!this.saved
  }

  // A key that stopped working is said on the screen until a good one comes, or it works again.
  private async used<T>(run: () => Promise<T>): Promise<T> {
    try {
      const out = await run()
      if (this.error) {
        this.error = undefined
        this.deps.changed()
      }
      return out
    } catch (e) {
      if (e instanceof SpeechRefusal && e.badKey && this.error !== e.message) {
        this.error = e.message
        this.deps.changed()
      }
      throw e
    }
  }

  async state(): Promise<SpeechState> {
    await this.open()
    const credits = this.saved ? await this.service().credits() : undefined
    return { connected: this.connected, model: callModel(this.saved?.model), ...(this.error ? { error: this.error } : {}), ...(credits ?? {}) }
  }

  // The key is tried before it is kept: one that can't even list the voices is of no use.
  async connect(key: string): Promise<SpeechState> {
    const clean = key.trim()
    if (!/^[\x21-\x7e]{16,200}$/.test(clean)) throw new UserError(L('core.speech.notAKey'))
    await this.open()
    await this.service(clean).voices()
    const same = this.saved?.key === clean
    if (!same) {
      this.saved = { key: clean, ...(this.saved?.model ? { model: this.saved.model } : {}) }
      await this.deps.secrets.setJson(KEY, this.saved)
    }
    this.error = undefined
    this.deps.changed()
    return this.state()
  }

  async disconnect(): Promise<void> {
    await this.open()
    const { saved } = this
    if (saved?.attendant) await this.service().dropAttendant(saved.attendant)
    this.saved = undefined
    this.error = undefined
    this.previews.clear()
    await this.deps.secrets.set(KEY, undefined)
    this.deps.changed()
  }

  async voices(query?: string): Promise<VoiceOption[]> {
    await this.open()
    return this.listed(await this.used(() => this.service().voices(query)))
  }

  async library(p: { q?: string; gender?: VoiceGender; page?: number }): Promise<VoiceLibrary> {
    await this.open()
    const page = Number.isInteger(p.page) ? Math.min(Math.max(p.page!, 0), 200) : 0
    const { voices, more } = await this.used(() => this.service().library({ ...(p.q ? { query: p.q } : {}), ...(p.gender ? { gender: p.gender } : {}), page, language: callLanguage() }))
    return { voices: this.listed(voices), more }
  }

  private listed(list: Found[]): VoiceOption[] {
    for (const v of list) if (v.preview) this.previews.set(v.id, v.preview)
    return list.map(({ preview: _, ...v }) => v)
  }

  // Makes sure the account has a voice. The service puts one of its library there when a text is spoken with it, which
  // asks nothing more of the key than speaking does; a word is enough, and costs about 3 credits.
  async take(voice: string): Promise<void> {
    await this.open()
    await this.used(async () => {
      const s = this.service()
      if (await s.has(voice)) return
      await s.say(L('core.speech.hello'), voice, callLanguage())
      if (!(await s.has(voice))) throw new UserError(L('core.speech.voiceGone'))
    })
  }

  // A voice's sample as a data URL: the window plays nothing from the network by itself.
  async sample(id: string): Promise<string> {
    const at = this.previews.get(id)
    if (!at) throw new UserError(L('core.speech.sampleDidntCome'))
    const { data, mime } = await this.service().sample(at)
    return `data:${mime};base64,${data.toString('base64')}`
  }

  async say(text: string, voice: string): Promise<Buffer> {
    await this.open()
    return this.used(() => this.service().say(text, voice, callLanguage()))
  }

  // ---------- a call ----------

  private recipe(): string {
    return createHash('sha256').update(JSON.stringify([this.deps.tools(), callLanguage(), callModel(this.saved?.model), 1])).digest('hex').slice(0, 16)
  }

  // Made on the first call, and again when what it can do changed in a new version (or someone deleted it there).
  private attendant(again = false): Promise<Attendant> {
    const { saved } = this
    if (!saved) throw new UserError(L('core.speech.notConnected'))
    if (!again && saved.attendant?.made === this.recipe()) return Promise.resolve(saved.attendant)
    return (this.making ??= (async () => {
      const s = this.service()
      const old = saved.attendant
      const made = { ...(await s.makeAttendant(this.deps.tools(), callLanguage(), callModel(saved.model))), made: this.recipe() }
      if (this.saved === saved) {
        saved.attendant = made
        await this.deps.secrets.setJson(KEY, saved)
      }
      if (old) void s.dropAttendant(old)
      return made
    })().finally(() => (this.making = undefined)))
  }

  // Another mind for the calls, from the next one on. What was made in the account is made again now, so that call
  // doesn't wait for it; if that fails, the call itself tries again, and says what is wrong.
  async setModel(id: string): Promise<SpeechState> {
    await this.open()
    const { saved } = this
    if (!saved) throw new UserError(L('core.speech.notConnected'))
    const model = callModel(id)
    if (model !== callModel(saved.model)) {
      saved.model = model
      await this.deps.secrets.setJson(KEY, saved)
      this.deps.changed()
      if (saved.attendant) await this.ready().catch(() => undefined)
    }
    return this.state()
  }

  // What a call needs, made before the first one: a problem shows when calls are turned on, not when someone rings.
  async ready(): Promise<void> {
    await this.open()
    await this.used(() => this.attendant())
  }

  async talk(ask: Omit<TalkAsk, 'language'>, hooks: TalkHooks): Promise<Talk> {
    await this.open()
    const full = { ...ask, language: callLanguage() }
    // One that left the account meanwhile comes back, or the call doesn't open.
    await this.take(ask.voice)
    return this.used(async () => {
      try {
        return await this.service().talk(await this.attendant(), full, hooks)
      } catch (e) {
        if (!(e instanceof SpeechRefusal) || e.status !== 404) throw e
        return this.service().talk(await this.attendant(true), full, hooks)
      }
    })
  }
}
