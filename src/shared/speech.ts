// An agent's voice: the one a voice service (ElevenLabs) speaks with for it, in an audio message and on a call.
// The service is the team's, connected once with its key; each agent picks a voice of its own.

export interface AgentVoice {
  id: string // the service's id for it
  name: string // as the service called it when it was picked
}

export interface VoiceOption extends AgentVoice {
  about?: string // what tells it apart: "feminina · calma · brasileira"
  sample?: boolean // a sample can be played
}

// A page of the service's public library, in the language the agents speak.
export interface VoiceLibrary {
  voices: VoiceOption[]
  more: boolean
}
export const VOICE_GENDERS = ['female', 'male'] as const
export type VoiceGender = (typeof VOICE_GENDERS)[number]

// What thinks during a call, run by the voice service and paid there: the agent's own model takes too long to start
// answering. Each was tried on a real call (2027-01-02); gpt-6-luna hung up in the middle of it, twice, and isn't here.
export const CALL_MODELS = [
  { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
  { id: 'gpt-5.4-mini', name: 'GPT-5.4 mini', effort: 'none' } // thinking first, it takes 8 s to say a word
] as const satisfies readonly { id: string; name: string; effort?: string }[]
export type CallModel = (typeof CALL_MODELS)[number]['id']
// The saved one, or the first when none was picked (or it left the list).
export const callModel = (id: unknown): CallModel => CALL_MODELS.find((m) => m.id === id)?.id ?? CALL_MODELS[0].id

export interface SpeechState {
  connected: boolean
  model: CallModel // what thinks during a call
  error?: string // why the key stopped working, in words
  used?: number // credits used in this period, and how many the plan has: only when the key may say
  limit?: number
}

// An audio message's words: about a minute and a half said aloud. Longer than that, it is a text.
export const SAY_MAX = 1_200

const ID = /^[A-Za-z0-9_-]{5,80}$/

export function cleanVoice(v: unknown): AgentVoice | undefined {
  if (!v || typeof v !== 'object') return undefined
  const { id, name } = v as Partial<AgentVoice>
  if (typeof id !== 'string' || !ID.test(id)) return undefined
  const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
  return { id, name: clean || id }
}
