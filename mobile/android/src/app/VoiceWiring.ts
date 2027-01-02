// Pure voice wiring helpers for Android / React Native (`Root.tsx`, `ReadAloud.ts`, etc.).
// Zero React, React Native, or Expo imports so Vitest runs them directly under Node.
import type { Agent, Approval, Conversation } from '../core/Models'
import {
  VoiceApprovalGuard,
  type VoiceApprovalDecision,
  type VoiceRiskLevel,
} from '../core/VoiceApprovalGuard'
import { VoiceSpeechSanitizer, type VoiceLocale } from '../core/VoiceReplyPlayback'
import { VoiceRouter, type VoiceRoutingContext } from '../core/VoiceRouter'

export interface VoiceConversationContext {
  readonly pinnedIds: string[]
  readonly recentAgentIds: string[]
}

export interface VoiceRecipientSuggestion {
  readonly agentId: string
  readonly cleanedText: string
}

export interface ApprovalRiskClassification {
  readonly risk: VoiceRiskLevel
  readonly requiresManualConfirmation: boolean
  readonly isHighRisk: boolean
  readonly allowVoiceAutoApprove: false
  readonly decision: VoiceApprovalDecision
}

/**
 * Maps pinned and recent DM conversations onto active team agent IDs,
 * preserving conversation recency order and deduplicating agent IDs.
 */
export function deriveVoiceContext(
  chatPins: ReadonlySet<string> | Iterable<string>,
  recentConversations: readonly Conversation[],
  team: readonly Agent[],
): VoiceConversationContext {
  const pinSet = chatPins instanceof Set ? chatPins : new Set(chatPins)
  const activeTeamIds = new Set(team.filter((a) => a.isTeam).map((a) => a.id))

  const pinnedIds: string[] = []
  const pinnedSeen = new Set<string>()
  const recentAgentIds: string[] = []
  const recentSeen = new Set<string>()

  for (const conv of recentConversations) {
    if (conv.isChannel) continue
    const agentId = conv.name
    if (!activeTeamIds.has(agentId)) continue

    if (pinSet.has(conv.id) && !pinnedSeen.has(agentId)) {
      pinnedSeen.add(agentId)
      pinnedIds.push(agentId)
    }
    if (!recentSeen.has(agentId)) {
      recentSeen.add(agentId)
      recentAgentIds.push(agentId)
    }
  }

  return { pinnedIds, recentAgentIds }
}

/**
 * Wraps `VoiceRouter.route` and returns a recipient suggestion only when
 * the transcript yields a non-fallback match with a valid agent ID.
 */
export function suggestVoiceRecipient(
  text: string,
  agents: readonly Agent[],
  context: VoiceRoutingContext = {},
): VoiceRecipientSuggestion | null {
  const route = VoiceRouter.route(text, agents, context)
  if (route.kind === 'fallback' || !route.agentId) return null
  return {
    agentId: route.agentId,
    cleanedText: route.cleanedPrompt,
  }
}

/**
 * Resolves an agent query (such as `tucano://speak?agent=...`) against active agents
 * by exact ID, handle (with or without leading `@`), case-insensitive name, or folded name.
 */
export function resolveVoiceAgent(
  query: string | null | undefined,
  agents: readonly Agent[],
): Agent | null {
  if (query == null) return null
  let bare = query.trim()
  if (bare.startsWith('@')) bare = bare.slice(1).trim()
  if (bare.length === 0) return null

  const active = agents.filter((a) => !a.archived)
  const byId = active.find((a) => a.id === bare)
  if (byId) return byId

  const lower = bare.toLowerCase()
  const byHandle = active.find((a) => {
    const handle = a.handle.trim()
    const bareHandle = handle.startsWith('@') ? handle.slice(1).trim() : handle
    return bareHandle.length > 0 && bareHandle.toLowerCase() === lower
  })
  if (byHandle) return byHandle

  const byName = active.find((a) => a.name.trim().toLowerCase() === lower)
  if (byName) return byName

  const folded = VoiceRouter.fold(bare)
  return active.find((a) => VoiceRouter.fold(a.name.trim()) === folded) ?? null
}

/** Strips markdown, links, long paths, and secrets before TTS playback. */
export function sanitizeSpeechReply(markdown: string, isEnglish: boolean): string {
  const locale: VoiceLocale = isEnglish ? 'en-US' : 'pt-BR'
  return VoiceSpeechSanitizer.sanitize(markdown, locale)
}

/**
 * Evaluates an approval's risk and confirmation requirements through `VoiceApprovalGuard`.
 *
 * Defaults `originatedByVoice` to `false` for on-screen approval cards so `allowVoiceAutoApprove`
 * stays `false` while preserving `allowAlways` for low/medium tap approvals; callers from a
 * voice flow can pass `originatedByVoice = true` to also force `allowAlways: false`.
 */
export function classifyApprovalRisk(
  approval: Pick<Approval, 'tool' | 'why' | 'highRisk'>,
  originatedByVoice = false,
): ApprovalRiskClassification {
  const decision = VoiceApprovalGuard.evaluate({
    toolName: approval.tool,
    actionSummary: approval.why,
    serverHighRisk: approval.highRisk,
    originatedByVoice,
  })
  return {
    risk: decision.risk,
    requiresManualConfirmation: decision.confirmation !== 'previewAndTap',
    isHighRisk: decision.risk === 'highRisk',
    allowVoiceAutoApprove: false,
    decision,
  }
}
