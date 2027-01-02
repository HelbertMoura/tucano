import Foundation
import SwiftUI
import TucanoCore

/// Derived pinned and recent DM agent identifiers in deterministic recency order.
struct VoiceConversationContext: Equatable, Hashable, Sendable {
    var pinnedIds: [String]
    var recentAgentIds: [String]

    init(pinnedIds: [String] = [], recentAgentIds: [String] = []) {
        self.pinnedIds = pinnedIds
        self.recentAgentIds = recentAgentIds
    }

    var routingContext: VoiceRoutingContext {
        VoiceRoutingContext(pinnedIds: pinnedIds, recentAgentIds: recentAgentIds)
    }
}

/// Risk classification for an approval card evaluated through `VoiceApprovalGuard`.
struct ApprovalRiskClassification: Equatable, Sendable {
    let risk: VoiceRiskLevel
    let requiresManualConfirmation: Bool
    let isHighRisk: Bool
    let allowVoiceAutoApprove: Bool
    let decision: VoiceApprovalDecision
}

/// Presentation payload for launching `SpeakSheet` from anywhere via `\.openSpeak`.
struct SpeakLaunch: Identifiable, Equatable, Sendable {
    let id = UUID()
    var agentId: String?
    var text: String?
}

/// Observable holder owned by `RootView` so Swift 6 `@Sendable` environment closures can
/// trigger `SpeakSheet` without capturing the full non-Sendable view value.
@MainActor @Observable
final class SpeakLauncher {
    var launch: SpeakLaunch?
    var pendingDrafts: [String: String] = [:]

    var isPresented: Bool {
        get { launch != nil }
        set {
            if !newValue {
                launch = nil
            }
        }
    }

    func open(agentId: String? = nil, text: String? = nil) {
        ReplyReader.shared.stop()
        let resolvedText: String?
        if let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            resolvedText = text
        } else if let agentId,
                  let pending = pendingDrafts[agentId],
                  !pending.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            resolvedText = pending
        } else {
            resolvedText = text
        }
        launch = SpeakLaunch(agentId: agentId, text: resolvedText)
    }

    func savePendingDraft(_ draft: String, for agentId: String) {
        if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            pendingDrafts.removeValue(forKey: agentId)
        } else {
            pendingDrafts[agentId] = draft
        }
    }

    func clearPendingDraft(for agentId: String) {
        pendingDrafts.removeValue(forKey: agentId)
    }

    func close() {
        launch = nil
    }
}

/// SwiftUI environment action mirroring `OpenURLAction` to present `SpeakSheet` from anywhere.
@MainActor
struct OpenSpeakAction: Sendable {
    private let handler: @MainActor @Sendable (String?, String?) -> Void

    nonisolated init(_ handler: @escaping @MainActor @Sendable (String?, String?) -> Void = { _, _ in }) {
        self.handler = handler
    }

    func callAsFunction(agentId: String? = nil, text: String? = nil) {
        handler(agentId, text)
    }
}

private struct OpenSpeakKey: EnvironmentKey {
    static let defaultValue = OpenSpeakAction()
}

extension EnvironmentValues {
    var openSpeak: OpenSpeakAction {
        get { self[OpenSpeakKey.self] }
        set { self[OpenSpeakKey.self] = newValue }
    }
}

/// Maps pinned and recent DM conversations onto active team agent IDs (order preserved, deduplicated).
func deriveVoiceContext(
    chatPins: Set<String>,
    recentConversations: [Conversation],
    team: [Agent]
) -> VoiceConversationContext {
    let activeTeamIds = Set(team.filter(\.isTeam).map(\.id))
    var pinnedIds: [String] = []
    var pinnedSeen = Set<String>()
    var recentAgentIds: [String] = []
    var recentSeen = Set<String>()

    for conversation in recentConversations where !conversation.isChannel {
        let agentId = conversation.name
        guard activeTeamIds.contains(agentId) else { continue }
        if chatPins.contains(conversation.id), pinnedSeen.insert(agentId).inserted {
            pinnedIds.append(agentId)
        }
        if recentSeen.insert(agentId).inserted {
            recentAgentIds.append(agentId)
        }
    }

    return VoiceConversationContext(pinnedIds: pinnedIds, recentAgentIds: recentAgentIds)
}

/// Wraps `VoiceRouter.route` and returns a suggestion only for non-fallback matches with a valid agent ID.
func suggestVoiceRecipient(
    _ text: String,
    agents: [Agent],
    context: VoiceRoutingContext = VoiceRoutingContext()
) -> (agentId: String?, cleanedText: String?)? {
    let route = VoiceRouter.route(text, agents: agents, context: context)
    guard route.kind != .fallback, let agentId = route.agentId, !agentId.isEmpty else {
        return nil
    }
    return (agentId: agentId, cleanedText: route.cleanedPrompt)
}

/// Resolves an agent query (such as `tucano://speak?agent=...`) against active agents
/// by exact ID, handle (with or without leading `@`), case-insensitive name, or folded name.
func resolveVoiceAgent(_ query: String?, in agents: [Agent]) -> Agent? {
    guard let query else { return nil }
    var bare = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if bare.hasPrefix("@") {
        bare.removeFirst()
        bare = bare.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    guard !bare.isEmpty else { return nil }

    let active = agents.filter { !$0.archived }
    if let byId = active.first(where: { $0.id == bare }) {
        return byId
    }

    let lower = bare.lowercased()
    if let byHandle = active.first(where: { agent in
        var handle = agent.handle.trimmingCharacters(in: .whitespacesAndNewlines)
        if handle.hasPrefix("@") {
            handle.removeFirst()
            handle = handle.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return !handle.isEmpty && handle.lowercased() == lower
    }) {
        return byHandle
    }

    if let byName = active.first(where: { $0.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == lower }) {
        return byName
    }

    let folded = VoiceRouter.fold(bare)
    return active.first { VoiceRouter.fold($0.name.trimmingCharacters(in: .whitespacesAndNewlines)) == folded }
}

/// Strips markdown, links, long paths, and secrets before TTS playback.
func sanitizeSpeechReply(_ markdown: String, isEnglish: Bool) -> String {
    let locale: VoiceLocale = isEnglish ? .enUS : .ptBR
    return VoiceSpeechSanitizer.sanitize(markdown, locale: locale)
}

/// Evaluates an approval's risk and confirmation requirements through `VoiceApprovalGuard`.
///
/// Defaults `originatedByVoice` to `false` for on-screen approval cards so `allowVoiceAutoApprove`
/// stays `false` while preserving `allowAlways` for low/medium tap approvals; callers from a
/// voice flow can pass `originatedByVoice: true` to also force `allowAlways: false`.
func classifyApprovalRisk(
    _ approval: Approval,
    originatedByVoice: Bool = false
) -> ApprovalRiskClassification {
    let decision = VoiceApprovalGuard.evaluate(
        VoiceActionRequest(
            toolName: approval.tool,
            actionSummary: approval.why,
            serverHighRisk: approval.highRisk,
            originatedByVoice: originatedByVoice
        )
    )
    return ApprovalRiskClassification(
        risk: decision.risk,
        requiresManualConfirmation: decision.confirmation != .previewAndTap,
        isHighRisk: decision.risk == .highRisk,
        allowVoiceAutoApprove: false,
        decision: decision
    )
}
