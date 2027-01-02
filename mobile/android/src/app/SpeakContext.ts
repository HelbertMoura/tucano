import { createContext, useContext } from 'react'

export interface SpeakLaunchOptions {
  readonly agentId?: string | null
  readonly text?: string | null
}

export type OpenSpeakHandler = (options?: SpeakLaunchOptions) => void

/**
 * React context provided by `Root.tsx` so any screen (`TabBar`, `Today`, `Team`, `Chat`)
 * can trigger `SpeakSheet` without circular imports.
 */
export const LocalOpenSpeak = createContext<OpenSpeakHandler>(() => {})

/** Opens the global "Peça falando" sheet with an optional preselected agent and draft text. */
export function useOpenSpeak(): OpenSpeakHandler {
  return useContext(LocalOpenSpeak)
}
