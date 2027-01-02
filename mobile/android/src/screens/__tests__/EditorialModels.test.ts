import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { Agent, Conversation } from '../../core/Models'
import {
  filterTeamAgents,
  formatChatsSubtitle,
  formatTeamCounts,
  splitPinnedConversations,
  summarizeTeamCounts,
  type TeamPresenceKind,
} from '../EditorialModels'

const modelsPath = join(import.meta.dirname, '..', 'EditorialModels.ts')

const ptTranslate = (key: string, ...args: unknown[]): string => {
  let i = 0
  return key.replace(/%(lld|@)/g, () => String(args[i++] ?? ''))
}

const lia = Agent.decode({ id: 'a-lia', name: 'Lia', handle: 'lia', color: 'sky' })
const theo = Agent.decode({ id: 'a-theo', name: 'Theo', handle: 'theo', color: 'amber' })
const nina = Agent.decode({ id: 'a-nina', name: 'Nina', handle: 'nina', color: 'rose' })

describe('EditorialModels pure helpers', () => {
  test('EditorialModels.ts stays free of React, React Native, and Expo imports', () => {
    const src = readFileSync(modelsPath, 'utf8')
    expect(src).not.toMatch(/from\s+['"](?:react|react-native|expo)/)
  })

  test('formatChatsSubtitle omits zero parts and handles singular vs plural', () => {
    expect(formatChatsSubtitle(0, 0, ptTranslate)).toBeNull()
    expect(formatChatsSubtitle(1, 0, ptTranslate)).toBe('1 não lida')
    expect(formatChatsSubtitle(3, 0, ptTranslate)).toBe('3 não lidas')
    expect(formatChatsSubtitle(0, 2, ptTranslate)).toBe('2 trabalhando')
    expect(formatChatsSubtitle(2, 1, ptTranslate)).toBe('2 não lidas · 1 trabalhando')
  })

  test('splitPinnedConversations separates pinned and unpinned preserving order', () => {
    const c1 = new Conversation({ id: 'c1', kind: 'dm', name: lia.id })
    const c2 = new Conversation({ id: 'c2', kind: 'dm', name: theo.id })
    const c3 = new Conversation({ id: 'c3', kind: 'channel', name: 'geral' })
    const c4 = new Conversation({ id: 'c4', kind: 'dm', name: nina.id })

    const pins = new Set(['c3', 'c1'])
    const split = splitPinnedConversations([c1, c2, c3, c4], pins)

    expect(split.pinned.map((c) => c.id)).toEqual(['c1', 'c3'])
    expect(split.recent.map((c) => c.id)).toEqual(['c2', 'c4'])
  })

  test('summarizeTeamCounts, formatTeamCounts, and filterTeamAgents work deterministically', () => {
    const kindMap = new Map<string, TeamPresenceKind>([
      [lia.id, 'working'],
      [theo.id, 'waiting'],
      [nina.id, 'free'],
    ])
    const getKind = (a: Agent): TeamPresenceKind => kindMap.get(a.id) ?? 'free'

    const counts = summarizeTeamCounts([lia, theo, nina], getKind)
    expect(counts).toEqual({ total: 3, working: 1, waiting: 1 })

    expect(formatTeamCounts(counts, ptTranslate)).toBe('3 agentes · 1 trabalhando')
    expect(formatTeamCounts({ total: 1, working: 0, waiting: 0 }, ptTranslate)).toBe('1 agente')
    expect(formatTeamCounts({ total: 0, working: 0, waiting: 0 }, ptTranslate)).toBeNull()

    expect(filterTeamAgents([lia, theo, nina], 'all', getKind).map((a) => a.id)).toEqual([lia.id, theo.id, nina.id])
    expect(filterTeamAgents([lia, theo, nina], 'working', getKind).map((a) => a.id)).toEqual([lia.id])
    expect(filterTeamAgents([lia, theo, nina], 'waiting', getKind).map((a) => a.id)).toEqual([theo.id])
  })
})
