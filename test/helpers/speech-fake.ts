// A stand-in for ElevenLabs: its API answers from memory, and a test drives the other end of a call's WebSocket.
import { Speech } from '../../src/core/speech'
import type { Socket } from '../../src/core/speech/elevenlabs'
import { callTools } from '../../src/core/whatsapp/calls'

export const OGG = (() => {
  // An Ogg Opus file cut to what is read of one: the header page with its pre-skip, and a last page that says how long it is.
  const head = Buffer.alloc(47)
  head.write('OggS', 0)
  head.write('OpusHead', 28)
  head.writeUInt16LE(312, 38)
  const last = Buffer.alloc(30)
  last.write('OggS', 0)
  last.writeBigInt64LE(BigInt(48_000 * 7 + 312), 6)
  return Buffer.concat([head, last])
})()

type Listener = (e: unknown) => void

export class FakeSocket implements Socket {
  readyState: 0 | 1 | 2 | 3 = 0
  sent: Record<string, unknown>[] = []
  closed = false
  private on = new Map<string, Listener[]>()
  constructor(readonly url: string) {}
  addEventListener(type: string, fn: unknown): void {
    this.on.set(type, [...(this.on.get(type) ?? []), fn as Listener])
  }
  private fire(type: string, e: unknown): void {
    for (const fn of this.on.get(type) ?? []) fn(e)
  }
  send(data: unknown): void {
    this.sent.push(JSON.parse(String(data)) as Record<string, unknown>)
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.readyState = 3
  }
  open(format = 'pcm_16000'): void {
    this.readyState = 1
    this.fire('open', {})
    this.says({ type: 'conversation_initiation_metadata', conversation_initiation_metadata_event: { conversation_id: 'c1', agent_output_audio_format: format, user_input_audio_format: 'pcm_16000' } })
  }
  says(m: unknown): void {
    this.fire('message', { data: JSON.stringify(m) })
  }
  drops(code = 1000): void {
    this.readyState = 3
    this.fire('close', { code })
  }
}

export interface FakeEleven {
  speech: Speech
  calls: { method: string; path: string; body?: Record<string, unknown> }[]
  sockets: FakeSocket[]
  secrets: Map<string, unknown>
  refuse?: { path: RegExp; status: number; detail?: unknown }
  autoOpen: boolean
  outside: Set<string> // voices the account doesn't have; speaking with one brings it, unless it is in `lost`
  lost: Set<string>
}

export function fakeEleven(): FakeEleven {
  const secrets = new Map<string, unknown>()
  let made = 0
  const f: FakeEleven = { calls: [], sockets: [], secrets, autoOpen: true, outside: new Set(['da-biblioteca']), lost: new Set(['perdida']) } as unknown as FakeEleven
  const json = (v: unknown, status = 200): Response => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
  f.speech = new Speech({
    secrets: {
      getJson: async <T>(k: string) => secrets.get(k) as T | undefined,
      setJson: async (k, v) => void secrets.set(k, structuredClone(v)),
      set: async (k) => void secrets.delete(k)
    },
    changed: () => {},
    tools: callTools,
    fetch: (async (url: string, init?: RequestInit) => {
      const path = String(url).replace('https://api.elevenlabs.io', '')
      f.calls.push({ method: init?.method ?? 'GET', path, ...(init?.body ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}) })
      if (f.refuse?.path.test(path)) return json({ detail: f.refuse.detail }, f.refuse.status)
      if (path.startsWith('/v2/voices')) return json({ voices: [{ voice_id: 'voz-da-lia', name: 'Lia', labels: { gender: 'female', accent: 'brazilian' }, preview_url: 'https://cdn.example/lia.mp3' }, { voice_id: 'sem-nome' }] })
      if (path.startsWith('/v1/user/subscription')) return json({ character_count: 1200, character_limit: 30_000 })
      if (path.startsWith('/v1/shared-voices')) return json({ voices: [{ voice_id: 'da-biblioteca', name: 'Bea - Calm', gender: 'female', age: 'middle_aged', preview_url: 'https://cdn.example/bea.mp3' }], has_more: path.includes('page=0') })
      const voice = /^\/v1\/(?:voices|text-to-speech)\/([^?]+)/.exec(path)?.[1] ?? ''
      if (f.lost.has(voice) || (path.startsWith('/v1/voices/') && f.outside.has(voice))) return json({ detail: { type: 'not_found', code: 'voice_not_found', status: 'voice_not_found' } }, 400)
      if (path.startsWith('/v1/voices/')) return json({ voice_id: voice })
      f.outside.delete(voice)
      if (path.startsWith('/v1/text-to-speech/')) return new Response(new Uint8Array(OGG), { headers: { 'content-type': 'audio/ogg' } })
      if (path === '/v1/convai/tools') return json({ id: `tool${++made}` })
      if (path === '/v1/convai/agents/create') return json({ agent_id: `agent${++made}` })
      if (path.startsWith('/v1/convai/conversation/get-signed-url')) return json({ signed_url: 'wss://api.elevenlabs.io/x?signature=1' })
      if (path.startsWith('https://cdn.example/')) return new Response('mp3', { headers: { 'content-type': 'audio/mpeg' } })
      return json({}, init?.method === 'DELETE' ? 200 : 404)
    }) as typeof fetch,
    socket: (url) => {
      const s = new FakeSocket(url)
      f.sockets.push(s)
      if (f.autoOpen) setTimeout(() => s.open(), 0)
      return s
    }
  })
  return f
}
