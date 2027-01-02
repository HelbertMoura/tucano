// The agents' voice service (src/core/speech): the key, the voices, words as audio, and the WebSocket of a call.
import { describe, expect, it, vi } from 'vitest'
import { refusal, talk, voicesOf, type TalkHooks } from '../src/core/speech/elevenlabs'
import { asVoiceNote, oggSeconds } from '../src/core/whatsapp/media'
import { cleanVoice } from '../src/shared/speech'
import { fakeEleven, FakeSocket, OGG } from './helpers/speech-fake'

const KEY = 'sk_0123456789abcdef'

describe('the key', () => {
  it('is tried before it is kept, and forgotten with what was made in the account', async () => {
    const f = fakeEleven()
    f.refuse = { path: /voices/, status: 401, detail: { status: 'invalid_api_key' } }
    await expect(f.speech.connect(KEY)).rejects.toThrow(/recusou a chave/)
    expect(f.secrets.size).toBe(0)
    f.refuse = undefined
    expect(await f.speech.connect(KEY)).toEqual({ connected: true, model: 'gemini-3.5-flash', used: 1200, limit: 30_000 })
    await f.speech.ready()
    await f.speech.disconnect()
    expect(f.speech.connected).toBe(false)
    expect(f.secrets.size).toBe(0)
    expect(f.calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual(['/v1/convai/agents/agent3', '/v1/convai/tools/tool1', '/v1/convai/tools/tool2'])
  })

  it('that isn\'t one is refused without asking the service', async () => {
    const f = fakeEleven()
    for (const k of ['', 'abc', 'a chave que o Edu mandou ontem']) await expect(f.speech.connect(k)).rejects.toThrow(/não parece uma chave/)
    expect(f.calls).toEqual([])
  })

  it('that stops working says so on the screen, until it works again', async () => {
    const f = fakeEleven()
    await f.speech.connect(KEY)
    f.refuse = { path: /text-to-speech/, status: 401 }
    await expect(f.speech.say('oi', 'v')).rejects.toThrow()
    expect((await f.speech.state()).error).toMatch(/recusou a chave/)
    f.refuse = undefined
    await f.speech.say('oi', 'v')
    expect((await f.speech.state()).error).toBeUndefined()
  })
})

it('lets the person pick what thinks during a call, and keeps it', async () => {
  const f = fakeEleven()
  await f.speech.connect(KEY)
  const made = (): { llm?: string; reasoning_effort?: string }[] =>
    f.calls.filter((c) => c.path === '/v1/convai/agents/create').map((c) => (c.body as { conversation_config: { agent: { prompt: { llm?: string; reasoning_effort?: string } } } }).conversation_config.agent.prompt)
  // Before the first call there is nothing in the account to make again.
  expect((await f.speech.setModel('claude-haiku-5-5')).model).toBe('claude-haiku-5-5')
  expect(made()).toEqual([])
  await f.speech.ready()
  await f.speech.setModel('gpt-5.4-mini')
  await f.speech.setModel('gpt-5.4-mini')
  await f.speech.ready()
  expect(made().map((m) => [m.llm, m.reasoning_effort])).toEqual([['claude-haiku-5-5', undefined], ['gpt-5.4-mini', 'none']])
  // Another key keeps the choice; a model that isn't on the list is the usual one.
  expect((await f.speech.connect(`${KEY}x`)).model).toBe('gpt-5.4-mini')
  expect((await f.speech.setModel('outro')).model).toBe('gemini-3.5-flash')
})

it('says each refusal in words, never the service\'s own', () => {
  expect(refusal(401, { detail: { status: 'quota_exceeded', message: 'You have 3 credits, sk_secret' } }).message).toMatch(/créditos/)
  expect(refusal(401, { detail: { status: 'missing_permissions' } }).message).toMatch(/permissão/)
  expect(refusal(401, { detail: { status: 'missing_permissions' } }).badKey).toBe(false)
  const unknown = refusal(400, { detail: { type: 'authentication_error', code: 'invalid_api_key', message: 'API key is invalid.', status: 'invalid_api_key' } })
  expect(unknown.badKey).toBe(true)
  expect(unknown.message).toMatch(/recusou a chave/)
  expect(refusal(402, undefined).message).toMatch(/créditos/)
  expect(refusal(404, {}).status).toBe(404)
  expect(refusal(500, { detail: 'sk_secret boom' }).message).not.toContain('sk_secret')
})

it('reads the voices, leaves out what has no name, and keeps the sample\'s address to itself', async () => {
  const f = fakeEleven()
  await f.speech.connect(KEY)
  expect(await f.speech.voices('lia')).toEqual([{ id: 'voz-da-lia', name: 'Lia', about: 'feminina · brazilian', sample: true }])
  expect(f.calls.at(-1)!.path).toContain('search=lia')
  expect(await f.speech.sample('voz-da-lia')).toBe(`data:audio/mpeg;base64,${Buffer.from('mp3').toString('base64')}`)
  await expect(f.speech.sample('outra')).rejects.toThrow()
  expect(voicesOf(undefined)).toEqual([])
  expect(cleanVoice({ id: 'abc12', name: '  Lia   Brasil ' })).toEqual({ id: 'abc12', name: 'Lia Brasil' })
  for (const bad of [null, 'x', { id: '../x' }, { id: 7 }]) expect(cleanVoice(bad)).toBeUndefined()
})

describe('the library', () => {
  it('is searched in the language spoken, without what costs more or has its texts checked', async () => {
    const f = fakeEleven()
    await f.speech.connect(KEY)
    expect(await f.speech.library({ q: ' calma ', gender: 'female' })).toEqual({ voices: [{ id: 'da-biblioteca', name: 'Bea - Calm', about: 'feminina · meia-idade', sample: true }], more: true })
    const asked = new URLSearchParams(f.calls.at(-1)!.path.split('?')[1])
    expect(Object.fromEntries(asked)).toMatchObject({ locale: 'pt-BR', gender: 'female', search: 'calma', page: '0', include_custom_rates: 'false', include_live_moderated: 'false' })
    expect((await f.speech.library({ page: 1 })).more).toBe(false)
    expect(await f.speech.sample('da-biblioteca')).toMatch(/^data:audio/)
  })

  it('brings a voice into the account once, and says when it can\'t', async () => {
    const f = fakeEleven()
    await f.speech.connect(KEY)
    const spoken = (): number => f.calls.filter((c) => c.path.startsWith('/v1/text-to-speech/')).length
    await f.speech.take('da-biblioteca')
    await f.speech.take('da-biblioteca')
    expect(spoken()).toBe(1)
    await expect(f.speech.take('perdida')).rejects.toThrow(/não está mais na conta/)
    f.outside.add('outra')
    f.refuse = { path: /text-to-speech/, status: 402, detail: { type: 'payment_required', code: 'paid_plan_required', message: 'Free users cannot use library voices via the API.' } }
    await expect(f.speech.take('outra')).rejects.toThrow(/plano gratuito/)
  })

  // The service doesn't refuse a call with a voice the account doesn't have: it speaks with another one.
  it('never opens a call with a voice the account doesn\'t have', async () => {
    const f = fakeEleven()
    await f.speech.connect(KEY)
    const hooks = { audio() {}, hush() {}, said() {}, corrected() {}, tool: async () => '', ended() {} }
    await expect(f.speech.talk({ prompt: 'p', first: 'oi', voice: 'perdida', maxSeconds: 60 }, hooks)).rejects.toThrow(/não está mais na conta/)
    expect(f.sockets).toHaveLength(0)
    await f.speech.talk({ prompt: 'p', first: 'oi', voice: 'da-biblioteca', maxSeconds: 60 }, hooks)
    expect(f.outside.has('da-biblioteca')).toBe(false)
  })
})

it('knows how long an audio is, and leaves one that is already Opus as it came', async () => {
  expect(oggSeconds(OGG)).toBe(7)
  expect(oggSeconds(Buffer.from('not an ogg'))).toBe(0)
  expect(await asVoiceNote(OGG)).toBe(OGG)
  await expect(asVoiceNote(Buffer.from('not an audio'))).rejects.toThrow(/áudio/)
})

describe('what is made in the account', () => {
  it('is one attendant, used by every call, and made again when someone deleted it there', async () => {
    const f = fakeEleven()
    await f.speech.connect(KEY)
    const hooks = { audio() {}, hush() {}, said() {}, corrected() {}, tool: async () => '', ended() {} }
    const ask = { prompt: 'p', first: 'oi', voice: 'v', maxSeconds: 60 }
    await Promise.all([f.speech.talk(ask, hooks), f.speech.talk(ask, hooks)])
    const made = () => f.calls.filter((c) => c.path === '/v1/convai/agents/create')
    expect(made()).toHaveLength(1)
    const config = made()[0]!.body as { platform_settings: { auth: unknown; privacy: unknown } }
    expect(config.platform_settings.auth).toEqual({ enable_auth: true }) // no one else talks to it
    expect(config.platform_settings.privacy).toMatchObject({ record_voice: false })
    f.refuse = { path: /agent_id=agent3/, status: 404 }
    await f.speech.talk(ask, hooks)
    expect(made()).toHaveLength(2)
  })
})

describe('the line of a call', () => {
  const start = async () => {
    const s = new FakeSocket('wss://x')
    const hooks = { audio: vi.fn(), hush: vi.fn(), said: vi.fn(), corrected: vi.fn(), tool: vi.fn(async () => 'achei'), ended: vi.fn() } satisfies TalkHooks
    const opening = talk('wss://x', { prompt: 'Você é a Lia', first: 'Oi', language: 'pt', voice: 'v1', maxSeconds: 300 }, hooks, () => s)
    s.open()
    return { s, hooks, t: await opening }
  }

  it('starts with the agent\'s own words, voice and language', async () => {
    const { s } = await start()
    expect(s.sent[0]).toMatchObject({ type: 'conversation_initiation_client_data', conversation_config_override: { agent: { prompt: { prompt: 'Você é a Lia' }, first_message: 'Oi', language: 'pt' }, tts: { voice_id: 'v1' }, conversation: { max_duration_seconds: 300 } } })
  })

  it('carries sound both ways, answers pings, and drops what was cut by the person', async () => {
    const { s, hooks, t } = await start()
    t.hear(Buffer.from([1, 2]))
    expect(s.sent.at(-1)).toEqual({ user_audio_chunk: 'AQI=' })
    s.says({ type: 'ping', ping_event: { event_id: 9 } })
    expect(s.sent.at(-1)).toEqual({ type: 'pong', event_id: 9 })
    const say = (event_id: number) => s.says({ type: 'audio', audio_event: { audio_base_64: 'AQI=', event_id } })
    say(1)
    s.says({ type: 'interruption', interruption_event: { event_id: 1 } })
    say(1) // a late piece of what was cut
    say(2)
    expect(hooks.hush).toHaveBeenCalledTimes(1)
    expect(hooks.audio).toHaveBeenCalledTimes(2)
  })

  it('answers a tool, one that fails included', async () => {
    const { s, hooks } = await start()
    const ask = (id: string) => s.says({ type: 'client_tool_call', client_tool_call: { tool_name: 'look_up', tool_call_id: id, parameters: { query: 'preço' } } })
    ask('a')
    await vi.waitFor(() => expect(s.sent.at(-1)).toEqual({ type: 'client_tool_result', tool_call_id: 'a', result: 'achei', is_error: false }))
    hooks.tool.mockRejectedValueOnce(new Error('boom sk_secret'))
    ask('b')
    await vi.waitFor(() => expect(s.sent.at(-1)).toMatchObject({ tool_call_id: 'b', is_error: true }))
    expect(JSON.stringify(s.sent.at(-1))).not.toContain('sk_secret')
  })

  it('ends once: by itself, by a drop, or by hanging up', async () => {
    const a = await start()
    a.s.drops(1000)
    a.s.drops(1000)
    expect(a.hooks.ended.mock.calls).toEqual([[undefined]])
    const b = await start()
    b.s.drops(1006)
    expect(b.hooks.ended.mock.calls[0]![0]).toMatch(/caiu/)
    const c = await start()
    c.t.close()
    expect(c.s.closed).toBe(true)
    expect(c.hooks.ended).toHaveBeenCalledTimes(1)
  })

  it('that never opens, or speaks another format, is an error and not a call', async () => {
    const hooks = { audio() {}, hush() {}, said() {}, corrected() {}, tool: async () => '', ended: vi.fn() }
    const ask = { prompt: '', first: '', language: 'pt', voice: 'v', maxSeconds: 1 }
    const s = new FakeSocket('wss://x')
    const never = talk('wss://x', ask, hooks, () => s)
    s.drops(4001)
    await expect(never).rejects.toThrow(/não abriu/)
    const s2 = new FakeSocket('wss://x')
    const other = talk('wss://x', ask, hooks, () => s2)
    s2.open('ulaw_8000')
    await expect(other).rejects.toThrow(/não abriu/)
    expect(hooks.ended).not.toHaveBeenCalled()
  })
})
