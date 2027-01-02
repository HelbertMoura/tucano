import type { Agent, Conversation } from '../core/Models'

export type TranslateFn = (key: string, ...args: unknown[]) => string

export type TeamPresenceKind = 'working' | 'waiting' | 'free'

export type TeamActivityFilter = 'all' | 'working' | 'waiting'

export interface TeamCounts {
  readonly total: number
  readonly working: number
  readonly waiting: number
}

export interface PinnedSplit {
  readonly pinned: readonly Conversation[]
  readonly recent: readonly Conversation[]
}

/**
 * Formats the dynamic subtitle shown under the "Conversas" header
 * (e.g. "2 não lidas · 1 trabalhando"), omitting zero parts and returning null when both are 0.
 */
export function formatChatsSubtitle(
  unreadConversations: number,
  workingConversations: number,
  translate: TranslateFn,
): string | null {
  const parts: string[] = []
  if (unreadConversations > 0) {
    parts.push(
      unreadConversations === 1
        ? translate('1 não lida')
        : translate('%lld não lidas', unreadConversations),
    )
  }
  if (workingConversations > 0) {
    parts.push(translate('%lld trabalhando', workingConversations))
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * Splits conversations into pinned and recent lists while preserving original relative order.
 */
export function splitPinnedConversations(
  conversations: readonly Conversation[],
  chatPins: ReadonlySet<string>,
): PinnedSplit {
  const pinned: Conversation[] = []
  const recent: Conversation[] = []
  for (const c of conversations) {
    if (chatPins.has(c.id)) pinned.push(c)
    else recent.push(c)
  }
  return { pinned, recent }
}

/**
 * Counts total, working, and waiting agents for the Team header and filter chips.
 */
export function summarizeTeamCounts(
  agents: readonly Agent[],
  getKind: (agent: Agent) => TeamPresenceKind,
): TeamCounts {
  let working = 0
  let waiting = 0
  for (const agent of agents) {
    const kind = getKind(agent)
    if (kind === 'working') working++
    else if (kind === 'waiting') waiting++
  }
  return { total: agents.length, working, waiting }
}

/**
 * Formats the live roster summary kicker under the "Time" header
 * (e.g. "4 agentes · 1 trabalhando"), or null when there are no agents yet.
 */
export function formatTeamCounts(
  counts: TeamCounts,
  translate: TranslateFn,
): string | null {
  if (counts.total <= 0) return null
  const base = counts.total === 1
    ? translate('1 agente')
    : translate('%lld agentes', counts.total)
  if (counts.working <= 0) return base
  return `${base} · ${translate('%lld trabalhando', counts.working)}`
}

/**
 * Filters team agents by live activity chip selection.
 */
export function filterTeamAgents(
  agents: readonly Agent[],
  filter: TeamActivityFilter,
  getKind: (agent: Agent) => TeamPresenceKind,
): Agent[] {
  if (filter === 'all') return [...agents]
  return agents.filter((agent) => getKind(agent) === filter)
}
