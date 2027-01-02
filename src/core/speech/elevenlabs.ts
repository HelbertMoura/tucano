// ElevenLabs over its own API, with the key the person pasted: the voices, text turned into an audio message, and
// a live conversation (a call) over its WebSocket. Shapes read from elevenlabs.io/docs on 2027-01-01. Every answer
// is read defensively, every failure is a sentence, and neither the key nor the service's raw words reach a log.
import { L } from '../../shared/lang'
import { UserError } from '../../shared/errors'
import { CALL_MODELS, type CallModel, type VoiceGender, type VoiceOption } from '../../shared/speech'

// TUCANO_ELEVENLABS_URL points it elsewhere: a region of theirs, or a stand-in on this machine for a test.
const api = (): string => (process.env['TUCANO_ELEVENLABS_URL'] || 'https://api.elevenlabs.io').replace(/\/+$/, '')
const TIMEOUT_MS = 30_000
const SPEECH_TIMEOUT_MS = 60_000
const VOICES_MAX = 60
const LIBRARY_PAGE = 30
const SAMPLE_MAX = 3 * 1024 * 1024
// The one that is quick, speaks every language of the app and costs half of the big one.
const MODEL = 'eleven_v4_turbo'

type Fetch = typeof fetch
export type Socket = Pick<WebSocket, 'send' | 'close' | 'addEventListener' | 'readyState'>
export type SocketFactory = (url: string) => Socket

type Row = Record<string, unknown>
const rec = (v: unknown): Row | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : undefined)
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

// Thrown for what the service refused. `gone`: what was asked for isn't there; `badKey`: the key itself is refused.
export class SpeechRefusal extends UserError {
  constructor(
    text: string,
    readonly status: number,
    readonly badKey = false
  ) {
    super(text)
  }
}

// The service's own code for what went wrong ("quota_exceeded", "missing_permissions"), wherever it put it.
function codeOf(body: unknown): string {
  const d = rec(body)?.['detail']
  const r = rec(d)
  return [str(r?.['status']), str(r?.['code']), str(r?.['type']), str(r?.['message']), str(d)].join(' ').toLowerCase()
}

export function refusal(status: number, body: unknown): SpeechRefusal {
  const code = codeOf(body)
  // The free plan speaks with the account's voices, not with the library's. It comes as a payment refusal too.
  if (/paid_plan_required|library voice/.test(code)) return new SpeechRefusal(L('core.speech.libraryNeedsPlan'), status)
  if (/quota|credit|payment_required|billing/.test(code) || status === 402) return new SpeechRefusal(L('core.speech.noCreditsLeft'), status)
  if (/missing_permission|permission/.test(code)) return new SpeechRefusal(L('core.speech.keyLacksPermission'), status)
  // A key that doesn't exist comes as a 400, not a 401.
  if (status === 401 || /invalid_api_key/.test(code)) return new SpeechRefusal(L('core.speech.keyRefused'), status, true)
  if (status === 404 || /not_found|does not exist/.test(code)) return new SpeechRefusal(L('core.speech.voiceGone'), 404)
  if (status === 429) return new SpeechRefusal(L('core.speech.tooManyAtOnce'), status)
  return new SpeechRefusal(L('core.speech.serviceFailed', { status }), status)
}

const genderOf = (v: unknown): string => (v === 'female' ? L('core.speech.female') : v === 'male' ? L('core.speech.male') : '')

// "feminina · jovem · brasileira": the labels that tell one voice from another.
function describe(v: Row): string {
  const labels = rec(v['labels'])
  const said = genderOf(labels?.['gender'])
  const more = ['descriptive', 'accent'].map((k) => str(labels?.[k]).replace(/_/g, ' ')).filter(Boolean)
  return [said, ...more].filter(Boolean).join(' · ').slice(0, 80)
}

// A voice of the library has those on itself, all in English. Its name already tells its style, and every one in the
// list speaks the same language: who it sounds like is what is missing.
function describeShared(v: Row): string {
  const age = { young: L('core.speech.young'), middle_aged: L('core.speech.middleAged'), old: L('core.speech.old') }[str(v['age'])]
  return [genderOf(v['gender']), age].filter(Boolean).join(' · ')
}

export type Found = VoiceOption & { preview?: string } // the sample's address stays in the core

export function voicesOf(body: unknown, about: (v: Row) => string = describe): Found[] {
  const list = rec(body)?.['voices']
  return (Array.isArray(list) ? list : []).flatMap((x) => {
    const v = rec(x)
    const id = str(v?.['voice_id'])
    const name = str(v?.['name'])
    if (!v || !id || !name) return []
    const said = about(v)
    const preview = str(v['preview_url'])
    return [{ id, name, ...(said ? { about: said } : {}), ...(preview.startsWith('https://') ? { sample: true, preview } : {}) }]
  })
}

// ---------- a live conversation ----------

export interface TalkAsk {
  prompt: string
  first: string // what it says as soon as the line opens
  language: string // 'pt', 'en', 'tr'
  voice: string
  maxSeconds: number
}

export interface TalkHooks {
  audio(pcm: Buffer): void // what it says: 16 kHz mono PCM16, faster than it is heard
  hush(): void // the person spoke over it: what wasn't heard yet is dropped
  said(who: 'agent' | 'person', text: string): void
  corrected(was: string, now: string): void // cut in the middle: what of it was really said
  tool(name: string, args: Row): Promise<string>
  ended(error?: string): void // once, whoever ended it
}

export interface Talk {
  hear(pcm: Buffer): void
  close(): void
}

const OPEN_MS = 12_000
const RATE = 'pcm_16000'

// One conversation over a signed address. Resolves once the service says it is on.
export function talk(url: string, ask: TalkAsk, hooks: TalkHooks, socket: SocketFactory): Promise<Talk> {
  return new Promise((resolve, reject) => {
    const ws = socket(url)
    let on = false
    let over = false
    let cut = -1 // audio up to this event was interrupted: pieces of it still arriving aren't played
    const end = (error?: string): void => {
      if (over) return
      over = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        // already closed
      }
      if (on) hooks.ended(error)
      else reject(new UserError(error ?? L('core.speech.conversationDidntOpen')))
    }
    const timer = setTimeout(() => end(), OPEN_MS)
    timer.unref?.()
    const send = (v: Row): void => {
      if (!over && ws.readyState === 1) ws.send(JSON.stringify(v))
    }
    ws.addEventListener('open', () =>
      send({
        type: 'conversation_initiation_client_data',
        conversation_config_override: {
          agent: { prompt: { prompt: ask.prompt }, first_message: ask.first, language: ask.language },
          tts: { voice_id: ask.voice },
          conversation: { max_duration_seconds: ask.maxSeconds }
        },
        source_info: { source: 'websocket_api' }
      })
    )
    ws.addEventListener('message', (e) => {
      let m: Row | undefined
      try {
        m = rec(JSON.parse(String((e as MessageEvent).data)))
      } catch {
        return
      }
      if (!m || over) return
      const at = (k: string): Row => rec(m[k]) ?? {}
      switch (m['type']) {
        case 'conversation_initiation_metadata': {
          const meta = at('conversation_initiation_metadata_event')
          if (meta['agent_output_audio_format'] !== RATE || (meta['user_input_audio_format'] ?? RATE) !== RATE) return end(L('core.speech.conversationDidntOpen'))
          on = true
          clearTimeout(timer)
          return resolve({
            hear: (pcm) => send({ user_audio_chunk: pcm.toString('base64') }),
            close: () => end()
          })
        }
        case 'ping':
          return send({ type: 'pong', event_id: at('ping_event')['event_id'] })
        case 'audio': {
          const a = at('audio_event')
          const data = str(a['audio_base_64'])
          if (data && (num(a['event_id']) ?? cut + 1) > cut) hooks.audio(Buffer.from(data, 'base64'))
          return
        }
        case 'interruption':
          cut = Math.max(cut, num(at('interruption_event')['event_id']) ?? cut)
          return hooks.hush()
        case 'user_transcript': {
          const text = str(at('user_transcription_event')['user_transcript'])
          return text ? hooks.said('person', text) : undefined
        }
        case 'agent_response': {
          const text = str(at('agent_response_event')['agent_response'])
          return text ? hooks.said('agent', text) : undefined
        }
        case 'agent_response_correction': {
          const c = at('agent_response_correction_event')
          return hooks.corrected(str(c['original_agent_response']), str(c['corrected_agent_response']))
        }
        case 'client_tool_call': {
          const c = at('client_tool_call')
          const id = c['tool_call_id']
          void hooks.tool(str(c['tool_name']), rec(c['parameters']) ?? {}).then(
            (result) => send({ type: 'client_tool_result', tool_call_id: id, result, is_error: false }),
            () => send({ type: 'client_tool_result', tool_call_id: id, result: L('core.speech.toolFailed'), is_error: true })
          )
          return
        }
        case 'client_error':
          // Its words may carry what was said in the call: only its code is logged.
          console.error('[speech] the service reported an error', num(at('error_event')['code']) ?? '')
          return
      }
    })
    ws.addEventListener('error', () => end(on ? L('core.speech.lineDropped') : undefined))
    // 1000: it hung up by itself (its end_call, or the time was over). Anything else is a line that fell.
    ws.addEventListener('close', (e) => end(on && (e as CloseEvent).code !== 1000 ? L('core.speech.lineDropped') : undefined))
  })
}

// ---------- the service ----------

export interface ToolSpec {
  name: string
  description: string
  args: Record<string, string> // name → what goes in it, all text
}

// What Tucano made in the person's account: the one attendant every call goes through, and its tools.
export interface Attendant {
  agentId: string
  toolIds: string[]
}

export class ElevenLabs {
  constructor(
    private key: string,
    private net: { fetch?: Fetch; socket?: SocketFactory } = {}
  ) {}

  private async request(method: string, path: string, body?: unknown, ms = TIMEOUT_MS): Promise<Response> {
    let res: Response
    try {
      res = await (this.net.fetch ?? fetch)(`${api()}${path}`, {
        method,
        headers: { 'xi-api-key': this.key, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(ms)
      })
    } catch {
      throw new UserError(L('core.speech.cantReachService'))
    }
    if (!res.ok) throw refusal(res.status, await res.json().catch(() => undefined))
    return res
  }

  private async json(method: string, path: string, body?: unknown): Promise<Row> {
    const res = await this.request(method, path, body)
    return rec(await res.json().catch(() => undefined)) ?? {}
  }

  async voices(query = ''): Promise<Found[]> {
    const q = query.trim().slice(0, 100)
    return voicesOf(await this.json('GET', `/v2/voices?page_size=${VOICES_MAX}${q ? `&search=${encodeURIComponent(q)}` : ''}`))
  }

  // The public library, the ones on the rise first. Left out: voices that charge more than the plan's credits, and
  // those whose owner has every text checked before it is spoken.
  async library(p: { query?: string; gender?: VoiceGender; page?: number; language: string }): Promise<{ voices: Found[]; more: boolean }> {
    const q = new URLSearchParams({ page_size: String(LIBRARY_PAGE), page: String(p.page ?? 0), sort: 'trending', include_custom_rates: 'false', include_live_moderated: 'false' })
    // Portuguese here is Brazil's.
    if (p.language === 'pt') q.set('locale', 'pt-BR')
    else q.set('language', p.language)
    if (p.gender) q.set('gender', p.gender)
    const words = p.query?.trim().slice(0, 100)
    if (words) q.set('search', words)
    const body = await this.json('GET', `/v1/shared-voices?${q}`)
    return { voices: voicesOf(body, describeShared), more: body['has_more'] === true }
  }

  // Whether the account has it. A call with a voice it doesn't have isn't refused: it speaks with another one.
  async has(voice: string): Promise<boolean> {
    try {
      await this.request('GET', `/v1/voices/${encodeURIComponent(voice)}`)
      return true
    } catch (e) {
      if (e instanceof SpeechRefusal && e.status === 404) return false
      throw e
    }
  }

  // The voice's own sample, which costs nothing. The address is the service's, and only its audio is taken.
  async sample(preview: string): Promise<{ data: Buffer; mime: string }> {
    const res = await (this.net.fetch ?? fetch)(preview, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => undefined)
    const mime = res?.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
    const data = res?.ok && /^audio\//.test(mime) ? Buffer.from(await res.arrayBuffer()) : undefined
    if (!data?.length || data.length > SAMPLE_MAX) throw new UserError(L('core.speech.sampleDidntCome'))
    return { data, mime }
  }

  // Credits used and had, when the key is allowed to say.
  async credits(): Promise<{ used: number; limit: number } | undefined> {
    const r = await this.json('GET', '/v1/user/subscription').catch(() => undefined)
    const [used, limit] = [num(r?.['character_count']), num(r?.['character_limit'])]
    return used !== undefined && limit !== undefined ? { used, limit } : undefined
  }

  // Text as an audio message: Opus, what WhatsApp's own recordings are made of.
  async say(text: string, voice: string, language: string): Promise<Buffer> {
    const res = await this.request('POST', `/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=opus_48000_64`, { text, model_id: MODEL, language_code: language }, SPEECH_TIMEOUT_MS)
    const data = Buffer.from(await res.arrayBuffer())
    if (!data.length) throw new UserError(L('core.speech.serviceFailed', { status: res.status }))
    return data
  }

  // The attendant in the person's account. It knows nothing by itself: each call brings its own instructions, first
  // words, language and voice. It asks for a signed address (no one else talks to it), and keeps no recording.
  async makeAttendant(tools: readonly ToolSpec[], language: string, model: CallModel): Promise<Attendant> {
    const mind = CALL_MODELS.find((m) => m.id === model)!
    const toolIds: string[] = []
    for (const t of tools) {
      const made = await this.json('POST', '/v1/convai/tools', {
        tool_config: {
          type: 'client',
          name: t.name,
          description: t.description,
          expects_response: true,
          response_timeout_secs: 15,
          parameters: { type: 'object', required: Object.keys(t.args), properties: Object.fromEntries(Object.entries(t.args).map(([k, description]) => [k, { type: 'string', description }])) }
        }
      })
      const id = str(made['id'])
      if (!id) throw new UserError(L('core.speech.attendantNotMade'))
      toolIds.push(id)
    }
    const made = await this.json('POST', '/v1/convai/agents/create', {
      name: 'Tucano',
      tags: ['tucano'],
      conversation_config: {
        agent: {
          first_message: '',
          language,
          prompt: {
            prompt: L('core.speech.attendantAlone'),
            llm: mind.id,
            ...('effort' in mind ? { reasoning_effort: mind.effort } : {}),
            tool_ids: toolIds,
            built_in_tools: { end_call: { type: 'system', name: 'end_call', description: '', params: { system_tool_type: 'end_call' } } }
          }
        },
        tts: { model_id: MODEL, agent_output_audio_format: RATE },
        asr: { user_input_audio_format: RATE },
        conversation: {
          client_events: ['conversation_initiation_metadata', 'audio', 'interruption', 'user_transcript', 'agent_response', 'agent_response_correction', 'client_tool_call', 'client_error', 'ping']
        }
      },
      platform_settings: {
        auth: { enable_auth: true },
        privacy: { record_voice: false, retention_days: 1 },
        overrides: {
          conversation_config_override: {
            agent: { first_message: true, language: true, prompt: { prompt: true } },
            tts: { voice_id: true },
            conversation: { max_duration_seconds: true }
          }
        }
      }
    })
    const agentId = str(made['agent_id'])
    if (!agentId) throw new UserError(L('core.speech.attendantNotMade'))
    return { agentId, toolIds }
  }

  async dropAttendant(a: Attendant): Promise<void> {
    await this.request('DELETE', `/v1/convai/agents/${encodeURIComponent(a.agentId)}`).catch(() => undefined)
    for (const id of a.toolIds) await this.request('DELETE', `/v1/convai/tools/${encodeURIComponent(id)}`).catch(() => undefined)
  }

  async talk(a: Attendant, ask: TalkAsk, hooks: TalkHooks): Promise<Talk> {
    const url = str((await this.json('GET', `/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(a.agentId)}`))['signed_url'])
    if (!url.startsWith(api().startsWith('https://') ? 'wss://' : 'ws://')) throw new UserError(L('core.speech.conversationDidntOpen'))
    return talk(url, ask, hooks, this.net.socket ?? ((u) => new WebSocket(u)))
  }
}
