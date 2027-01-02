// A phone call an agent was on, as its conversation shows it (Run.call, on a line of the system's): who, how long
// and what was said. Read defensively by the screens: an old row, or another version's, may lack any of it.

export interface CallLine {
  who: 'agent' | 'person'
  text: string
}

// 'calling': it rings on the other side. 'live': talking. 'done': it ended after someone talked.
// 'unanswered': nobody picked up, or they declined. 'failed': it broke (`error` says how).
export type CallState = 'calling' | 'live' | 'done' | 'unanswered' | 'failed'

export interface CallCard {
  id: string
  direction: 'in' | 'out'
  agentId: string
  name: string // who is on the other side
  state: CallState
  at: number // when it was answered, or placed
  seconds?: number // once it ended
  lines: CallLine[]
  notes: string[] // what was agreed, as the agent wrote it down during the call
  error?: string
}

export const callOver = (c: Pick<CallCard, 'state'>): boolean => c.state !== 'calling' && c.state !== 'live'

// "3 min 12 s", "45 s"
export function callLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const m = Math.floor(s / 60)
  return m ? `${m} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`
}
