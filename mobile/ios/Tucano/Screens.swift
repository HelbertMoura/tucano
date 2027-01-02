import SwiftUI
import TucanoCore
import UIKit

/// Channels and direct messages, the latest first: who's working shows it, what's new is counted.
struct ChatsScreen: View {
    @Environment(Store.self) private var store
    @Environment(\.colorScheme) private var colorScheme
    @State private var search = ""
    @State private var filter = Filter.all
    @State private var newChannel = false
    @State private var newConversation = false
    @FocusState private var searching: Bool

    enum Filter: CaseIterable { case all, unread, agents, channels, people }

    var body: some View {
        let people = filter == .people ? withPeople : []
        var shown = store.recentConversations.filter { matches($0) && kept($0, people) }
        // Stable sort preserves recency in both groups without changing Today.
        if !store.chatPins.isEmpty {
            shown.sort { store.chatPins.contains($0.id) && !store.chatPins.contains($1.id) }
        }
        let unreadCount = store.conversations.filter { $0.unread > 0 }.count
        let workingCount = store.conversations.filter { isConversationWorking($0) }.count
        let subtitle = headerSubtitle(unreadCount: unreadCount, workingCount: workingCount)
        let pinned = (filter == .all && search.isEmpty && !store.chatPins.isEmpty) ? shown.filter { store.chatPins.contains($0.id) } : []
        let recent = (filter == .all && search.isEmpty && !pinned.isEmpty) ? shown.filter { !store.chatPins.contains($0.id) } : []
        let showSections = !pinned.isEmpty

        return ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Conversas").font(.display(34, .black)).foregroundStyle(Theme.text)
                            .accessibilityAddTraits(.isHeader)
                        if let subtitle {
                            Text(subtitle)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(workingCount > 0 ? Theme.actionText : Theme.text2)
                                .lineLimit(1)
                        }
                    }
                    Spacer()
                    Menu {
                        Button("Nova conversa", systemImage: "bubble.left") { newConversation = true }
                        Button("Novo canal", systemImage: "number") { newChannel = true }
                    } label: {
                        Image(systemName: "plus").font(.system(size: 19, weight: .bold)).foregroundStyle(Theme.onInk)
                            .frame(width: 44, height: 44).background(Theme.ink, in: Circle())
                    }
                    .accessibilityLabel("Nova conversa")
                }
                .padding(.top, 8)

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(filters, id: \.self) { f in
                            let chipTitle = (f == .unread && unreadCount > 0)
                                ? String(localized: "Não lidas (\(unreadCount))")
                                : title(f)
                            Chip(title: chipTitle, selected: filter == f) {
                                UISelectionFeedbackGenerator().selectionChanged()
                                withAnimation(.spring(duration: 0.3)) { filter = f }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }
                .padding(.horizontal, -20)
                .padding(.top, 16)

                searchField.padding(.top, 12)

                LazyVStack(alignment: .leading, spacing: 4) {
                    if showSections {
                        sectionHeader(String(localized: "Fixadas"), topPadding: 4)
                        ForEach(pinned) { c in
                            NavigationLink(value: Route.chat(c.id)) { row(c) }.buttonStyle(.plain)
                        }
                        if !recent.isEmpty {
                            sectionHeader(String(localized: "Recentes"), topPadding: 14)
                            ForEach(recent) { c in
                                NavigationLink(value: Route.chat(c.id)) { row(c) }.buttonStyle(.plain)
                            }
                        }
                    } else {
                        ForEach(shown) { c in
                            NavigationLink(value: Route.chat(c.id)) { row(c) }.buttonStyle(.plain)
                        }
                    }
                }
                .padding(.top, 14)

                if !search.isEmpty && filter == .all { FindResults(query: search) }
                if shown.isEmpty && (search.isEmpty || filter != .all) {
                    Text(emptyMessage)
                        .font(.system(size: 15)).foregroundStyle(Theme.text3)
                        .frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.bg)
        .refreshable { await store.reload() }
        .navigationTitle("Conversas")
        .toolbar(.hidden, for: .navigationBar)
        .sheet(isPresented: $newChannel) { NewChannelSheet { store.go(.chat($0)) } }
        .sheet(isPresented: $newConversation) { NewConversationSheet { store.go(.chat($0)) } }
    }

    private func isConversationWorking(_ c: Conversation) -> Bool {
        c.isChannel ? c.members.contains(where: store.isWorking) : store.isWorking(c.name)
    }

    private func headerSubtitle(unreadCount: Int, workingCount: Int) -> String? {
        var parts: [String] = []
        if unreadCount > 0 {
            parts.append(unreadCount == 1 ? String(localized: "1 não lida") : String(localized: "\(unreadCount) não lidas"))
        }
        if workingCount > 0 {
            parts.append(String(localized: "\(workingCount) trabalhando"))
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func sectionHeader(_ text: String, topPadding: CGFloat) -> some View {
        Text(text.uppercased())
            .font(.system(size: 12, weight: .bold))
            .tracking(0.6)
            .foregroundStyle(Theme.text3)
            .padding(.top, topPadding)
            .padding(.bottom, 6)
            .accessibilityAddTraits(.isHeader)
    }

    // People only on a Tucano with people.
    private var filters: [Filter] { store.isShared ? Filter.allCases : [.all, .unread, .agents, .channels] }

    private func title(_ f: Filter) -> String {
        switch f {
        case .all: String(localized: "Tudo")
        case .unread: String(localized: "Não lidas")
        case .agents: String(localized: "Agentes")
        case .channels: String(localized: "Canais")
        case .people: String(localized: "Pessoas")
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text3)
            TextField("Buscar conversas", text: $search).focused($searching).submitLabel(.search).autocorrectionDisabled()
            if !search.isEmpty {
                Button { search = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.text3).frame(width: 32, height: 32) }
                    .buttonStyle(.plain).accessibilityLabel("Limpar a busca")
            }
        }
        .font(.system(size: 16))
        .padding(.leading, 14).padding(.trailing, 6)
        .frame(minHeight: 44)
        .background(Theme.sunk, in: Capsule())
        .frame(maxWidth: .infinity)
        // While searching the tab bar steps aside for the keyboard: Cancelar gets out of it.
        .safeAreaInset(edge: .trailing, spacing: 8) {
            if searching {
                Button("Cancelar") { search = ""; searching = false }.font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.actionText)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .animation(.spring(duration: 0.25), value: searching)
    }

    private var emptyMessage: LocalizedStringKey {
        if filter == .unread {
            return search.isEmpty ? "Você está em dia." : "Nenhuma conversa não lida com esse nome."
        }
        return search.isEmpty ? "Nenhuma conversa aqui ainda." : "Nenhuma conversa com esse nome."
    }

    private func matches(_ c: Conversation) -> Bool { search.isEmpty || store.title(of: c).localizedCaseInsensitiveContains(search) }

    private func kept(_ c: Conversation, _ withPeople: Set<String>) -> Bool {
        switch filter {
        case .all: true
        case .unread: c.unread > 0
        case .agents: !c.isChannel && store.agent(c.name) != nil
        case .channels: c.isChannel
        case .people: (!c.isChannel && store.agent(c.name) == nil && store.person(c.name) != nil) || withPeople.contains(c.id)
        }
    }

    /// The conversations someone else of the team wrote in.
    private var withPeople: Set<String> {
        Set(store.messages.values.filter { $0.author.personId != nil && !store.isMine($0.author) }.map(\.conversationId))
    }

    private func writer(_ c: Conversation) -> String? {
        if !c.isChannel { return store.agent(c.name)?.name }
        let busy = c.members.filter(store.isWorking).compactMap { store.agent($0)?.name }
        return busy.count > 1 ? String(localized: "\(busy[0]) e mais \(busy.count - 1)") : busy.first
    }

    private func row(_ c: Conversation) -> some View {
        let last = store.last(in: c.id)
        let author = last.flatMap { store.agent($0.author.agentId) }
        let busy = c.isChannel ? c.members.contains(where: store.isWorking) : store.isWorking(c.name)
        let run = store.working.first { $0.conversationId == c.id }?.run
        return HStack(spacing: 14) {
            face(c, busy)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(c.isChannel ? "# \(c.name)" : store.title(of: c)).font(.system(size: 16, weight: .bold)).foregroundStyle(Theme.text).lineLimit(1)
                    Spacer(minLength: 0)
                    if store.chatPins.contains(c.id) {
                        Image(systemName: "pin.fill").font(.caption).foregroundStyle(Theme.text2)
                            .accessibilityLabel("Conversa fixada")
                    }
                    if let last { Text(When.ago(last.at)).font(.system(size: 13)).foregroundStyle(c.unread > 0 ? Theme.actionText : Theme.text3) }
                }
                HStack(spacing: 8) {
                    if busy {
                        let word = Activity.word(run)
                        HStack(spacing: 6) {
                            PulseActivityDot(color: Theme.action, size: 7)
                            Text(c.isChannel ? writer(c).map { "\($0) · \(word)" } ?? word : word)
                                .font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.actionText).lineLimit(1)
                                .contentTransition(.opacity)
                        }
                    } else {
                        if store.hasMainDraft(c.id) {
                            Text("Rascunho").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.actionText).lineLimit(1)
                        }
                        preview(last, author).font(.system(size: 15)).foregroundStyle(c.unread > 0 ? Theme.text : Theme.text2).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    if store.muted.contains(c.id) {
                        Image(systemName: "bell.slash.fill").font(.caption).foregroundStyle(Theme.text2)
                            .accessibilityLabel("Conversa silenciada")
                    }
                    if c.unread > 0 {
                        Text("\(c.unread)").font(.system(size: 12, weight: .bold)).foregroundStyle(.white).monospacedDigit()
                            .padding(.horizontal, 6).frame(minWidth: 22, minHeight: 22)
                            .background(Theme.action, in: Capsule())
                            .accessibilityLabel(String(localized: "\(c.unread) novas"))
                    }
                }
            }
        }
        .padding(.vertical, 12).padding(.horizontal, 10)
        .background {
            if busy {
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .fill(Theme.panel)
                    .overlay(
                        RoundedRectangle(cornerRadius: 22, style: .continuous)
                            .strokeBorder(colorScheme == .dark ? Theme.text.opacity(0.08) : Theme.border.opacity(0.55), lineWidth: 1)
                    )
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .padding(.horizontal, -10)
    }

    @ViewBuilder private func face(_ c: Conversation, _ busy: Bool) -> some View {
        if c.isChannel {
            GroupFace(agents: c.members.compactMap { store.agent($0) }, size: 52, working: busy, ring: busy ? Theme.panel : Theme.bg)
        } else if let a = store.agent(c.name) {
            AgentFace(agent: a, size: 52, working: busy)
        } else if let p = store.person(c.name) {
            PersonFace(person: p, size: 52)
        } else {
            AgentFace(agent: nil, size: 52)
        }
    }

    /// The last message, short: who wrote it (in bold, in a channel), then what.
    private func preview(_ m: Message?, _ author: Agent?) -> Text {
        guard let m else { return Text("Nenhuma mensagem ainda") }
        // In a DM the name is already the title.
        let inChannel = store.conversation(m.conversationId)?.isChannel == true
        let who = store.isMine(m.author) ? String(localized: "Você") : m.author.personId.map { store.name(ofPerson: $0) } ?? (inChannel ? author?.name : nil)
        let text = m.text.replacingOccurrences(of: #"[*_`#>]"#, with: "", options: .regularExpression).replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        let shown = text.isEmpty ? (m.run?.isWorking == true ? String(localized: "trabalhando…") : "…") : text
        guard let who else { return Text(verbatim: shown) }
        return Text(verbatim: "\(who): ").fontWeight(.semibold).foregroundStyle(Theme.text) + Text(verbatim: shown)
    }
}

/// A channel's face: two of its members, one over the other's corner, as a group shows in a chat list.
struct GroupFace: View {
    let agents: [Agent]
    var size: CGFloat = 52
    var working = false
    var ring: Color = Theme.bg // what's behind it, for the cut between the two faces

    var body: some View {
        let small = size * 0.65
        ZStack {
            if agents.count >= 2 {
                AgentFace(agent: agents[0], size: small).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                AgentFace(agent: agents[1], size: small)
                    .overlay { if !agents[1].inPlush { RoundedRectangle(cornerRadius: small * 0.3 + 3, style: .continuous).strokeBorder(ring, lineWidth: 3).padding(-3) } } // plush has no straight edge to cut
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            } else if let a = agents.first {
                AgentFace(agent: a, size: size)
            } else {
                Text("#").font(.system(size: size * 0.45, weight: .bold)).foregroundStyle(Theme.text2).frame(width: size, height: size).background(Theme.chip, in: RoundedRectangle(cornerRadius: size * 0.34, style: .continuous))
            }
        }
        .frame(width: size, height: size)
        .overlay { if working { WorkingRing(corner: size * 0.4).padding(-4) } }
        .accessibilityElement()
        .accessibilityLabel(agents.prefix(3).map(\.name).joined(separator: ", "))
    }
}

/// Pulsing activity indicator dot that stays static when Reduce Motion is enabled.
private struct PulseActivityDot: View {
    let color: Color
    var size: CGFloat = 6
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: size, height: size)
            .opacity(reduceMotion ? 1 : (pulse ? 0.35 : 1))
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 0.65).repeatForever(autoreverses: true)) {
                    pulse = true
                }
            }
            .onChange(of: reduceMotion) { _, reduced in
                if reduced {
                    pulse = false
                } else {
                    withAnimation(.easeInOut(duration: 0.65).repeatForever(autoreverses: true)) {
                        pulse = true
                    }
                }
            }
    }
}

/// The team: its agents as cards of their color, the people, and what the team knows (the wiki).
struct TeamScreen: View {
    @Environment(Store.self) private var store
    @Environment(\.openSpeak) private var openSpeak
    @Environment(\.colorScheme) private var colorScheme
    @State private var part = 0 // 0 Agentes, 1 Pessoas, 2 Wiki
    @State private var activityFilter = ActivityFilter.all
    @State private var creating = false
    @State private var meeting = false // the Tuca making a new agent with you
    @State private var inviting = false
    @Namespace private var segment
    private let columns = [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)]

    enum ActivityFilter { case all, working, waiting }

    private var workingCount: Int {
        store.team.filter { store.presence(of: $0.id).isWorking }.count
    }

    private var waitingCount: Int {
        store.team.filter { store.presence(of: $0.id) == .waiting }.count
    }

    private var rosterSummary: String? {
        let total = store.team.count
        guard total > 0 else { return nil }
        let base = total == 1 ? String(localized: "1 agente") : String(localized: "\(total) agentes")
        if workingCount > 0 {
            return "\(base) · \(String(localized: "\(workingCount) trabalhando"))"
        }
        return base
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Time").font(.display(34, .black)).foregroundStyle(Theme.text)
                            .accessibilityAddTraits(.isHeader)
                        if let rosterSummary {
                            Text(rosterSummary)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(workingCount > 0 ? Theme.actionText : Theme.text2)
                                .lineLimit(1)
                        }
                    }
                    Spacer()
                    action
                }
                .frame(minHeight: 44)
                picker
                if part == 0, store.team.count > 2 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            Chip(title: String(localized: "Todos"), selected: activityFilter == .all) {
                                UISelectionFeedbackGenerator().selectionChanged()
                                withAnimation(.spring(duration: 0.3)) { activityFilter = .all }
                            }
                            Chip(
                                title: workingCount > 0 ? String(localized: "Trabalhando (\(workingCount))") : String(localized: "Trabalhando"),
                                selected: activityFilter == .working
                            ) {
                                UISelectionFeedbackGenerator().selectionChanged()
                                withAnimation(.spring(duration: 0.3)) { activityFilter = .working }
                            }
                            Chip(
                                title: waitingCount > 0 ? String(localized: "Esperando (\(waitingCount))") : String(localized: "Esperando"),
                                selected: activityFilter == .waiting
                            ) {
                                UISelectionFeedbackGenerator().selectionChanged()
                                withAnimation(.spring(duration: 0.3)) { activityFilter = .waiting }
                            }
                        }
                        .padding(.horizontal, 20)
                    }
                    .padding(.horizontal, -20)
                }
            }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, part == 0 ? 4 : 10)

            switch part {
            case 1: ScrollView { PeopleContent(inviting: $inviting).padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 120) }.refreshable { await store.reload() }
            case 2: WikiScreen(embedded: true)
            default: agents
            }
        }
        .background(Theme.bg)
        .navigationTitle("Time")
        .toolbar(.hidden, for: .navigationBar)
        .sheet(isPresented: $creating) { AgentEditor(existing: nil) { store.go(.agent($0)) } }
        .sheet(isPresented: $meeting) { FirstAgentFlow(done: { meeting = false }).environment(store) }
    }

    private var parts: [String] { [String(localized: "Agentes"), String(localized: "Pessoas"), String(localized: "Wiki")] }

    /// Agentes · Pessoas · Wiki: a track, the chosen one a light capsule.
    private var picker: some View {
        HStack(spacing: 0) {
            ForEach(Array(parts.enumerated()), id: \.offset) { i, title in
                Button {
                    guard part != i else { return }
                    UISelectionFeedbackGenerator().selectionChanged()
                    withAnimation(.spring(duration: 0.3)) { part = i }
                } label: {
                    Text(title).font(.system(size: 14, weight: part == i ? .bold : .semibold))
                        .foregroundStyle(part == i ? Theme.text : Theme.text2)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background {
                            if part == i {
                                Capsule().fill(Theme.panel).shadow(color: .black.opacity(0.10), radius: 1.5, y: 1)
                                    .matchedGeometryEffect(id: "chosen", in: segment)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(part == i ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Theme.sunk, in: Capsule())
    }

    /// The round button by the title: what to add in the part you're in.
    @ViewBuilder private var action: some View {
        switch part {
        case 1:
            if store.isAdmin {
                Button { inviting = true } label: { round("person.badge.plus") }.accessibilityLabel("Convidar")
            }
        case 2:
            WikiAddMenu { round("plus") }.accessibilityLabel("Adicionar à wiki")
        default:
            Menu {
                if store.isAdmin { Button("Novo agente com a Tuca", systemImage: "sparkles") { meeting = true } }
                Button("Criar conversando com a Tuca", systemImage: "bubble.left.and.text.bubble.right") {
                    Task {
                        do { if let c = try await store.tuca() { store.go(.chat(c)) } } catch { store.problem = error.localizedDescription }
                    }
                }
                if store.isAdmin { Button("Criar do zero", systemImage: "square.and.pencil") { creating = true } }
            } label: { round("plus") }
            .accessibilityLabel("Novo agente")
        }
    }

    private func round(_ icon: String) -> some View {
        Image(systemName: icon).font(.system(size: 18, weight: .bold)).foregroundStyle(Theme.onInk)
            .frame(width: 44, height: 44).background(Theme.ink, in: Circle())
    }

    private var effectiveFilter: ActivityFilter { store.team.count > 2 ? activityFilter : .all }

    private var filteredAgents: [Agent] {
        switch effectiveFilter {
        case .all: store.team
        case .working: store.team.filter { store.presence(of: $0.id).isWorking }
        case .waiting: store.team.filter { store.presence(of: $0.id) == .waiting }
        }
    }

    private var agents: some View {
        let shown = filteredAgents
        return ScrollView {
            if store.org, store.team.count > 1, effectiveFilter == .all {
                NavigationLink(value: Route.org) { OrgEntry() }.buttonStyle(.plain).padding(.horizontal, 20).padding(.top, 12)
            }
            if shown.isEmpty && effectiveFilter != .all {
                Text(effectiveFilter == .working ? String(localized: "Ninguém trabalhando agora") : String(localized: "Ninguém esperando agora"))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.text3)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 48)
                    .padding(.horizontal, 20)
            } else {
                LazyVGrid(columns: columns, spacing: 12) {
                    ForEach(shown) { a in
                        card(a)
                    }
                    if store.isAdmin && effectiveFilter == .all {
                        Button { meeting = true } label: { newAgent }.buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 20).padding(.top, store.team.count > 2 ? 12 : 18).padding(.bottom, 20)
            }
        }
        .refreshable { await store.reload() }
    }

    private func card(_ a: Agent) -> some View {
        let presence = store.presence(of: a.id)
        let working = presence.isWorking
        let waiting = presence == .waiting
        let agentColor = Theme.agent(a.color, custom: a.customColor)
        let pillLabel = working ? String(localized: "Trabalhando") : waiting ? String(localized: "Esperando") : String(localized: "Livre")

        return ZStack(alignment: .topTrailing) {
            NavigationLink(value: Route.agent(a.id)) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 5) {
                        if working {
                            PulseActivityDot(color: Theme.action, size: 6)
                        } else if waiting {
                            Circle().fill(Theme.action).frame(width: 6, height: 6)
                        }
                        Text(pillLabel)
                            .font(.system(size: 11, weight: (working || waiting) ? .bold : .semibold))
                            .foregroundStyle((working || waiting) ? Theme.actionText : Theme.text2)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .background(
                        (working || waiting)
                            ? Theme.panel.opacity(colorScheme == .dark ? 0.88 : 0.92)
                            : Theme.panel.opacity(colorScheme == .dark ? 0.45 : 0.6),
                        in: Capsule()
                    )
                    .frame(minHeight: 28, alignment: .leading)
                    .padding(.trailing, 42)

                    AgentFace(agent: a, size: 64, working: working)
                        .padding(.top, 10)
                    Text(a.name).font(.display(22, .black)).foregroundStyle(Theme.text).lineLimit(1).minimumScaleFactor(0.8).padding(.top, 12)
                    Text(a.role).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.agentText(a.color, custom: a.customColor)).lineLimit(2)
                }
                .padding(16)
                .frame(maxWidth: .infinity, minHeight: 204, alignment: .topLeading)
                .background(Theme.agentSoft(a.color, custom: a.customColor), in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 28, style: .continuous)
                        .strokeBorder(agentColor.opacity(colorScheme == .dark ? 0.25 : 0.14), lineWidth: 1)
                )
                .contentShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(a.name), \(a.role), \(presence.line)")

            Button {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                openSpeak(agentId: a.id)
            } label: {
                Image(systemName: "mic.fill")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 36)
                    .background(Theme.action, in: Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.top, 10)
            .padding(.trailing, 10)
            .accessibilityLabel(String(localized: "Falar com \(a.name)"))
            .accessibilityHint(String(localized: "Abre o comando por voz para \(a.name)"))
        }
    }

    /// A new one, made with the Tuca.
    private var newAgent: some View {
        VStack(spacing: 12) {
            Image("Toucan").resizable().scaledToFill().frame(width: 52, height: 52).clipShape(RoundedRectangle(cornerRadius: 17, style: .continuous))
            VStack(spacing: 4) {
                Text("Novo agente").font(.system(size: 15, weight: .bold)).foregroundStyle(Theme.text)
                Text("A Tuca monta com você").font(.system(size: 13)).foregroundStyle(Theme.text2).multilineTextAlignment(.center)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, minHeight: 196)
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.track, style: StrokeStyle(lineWidth: 2, dash: [7, 5])))
        .contentShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

struct UsageBar: View {
    let used: Double
    let limit: Double
    var body: some View {
        let share = limit > 0 ? min(used / limit, 1) : 0
        VStack(alignment: .leading, spacing: 4) {
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.border)
                    Capsule().fill(share > 0.85 ? Theme.danger : Theme.accent).frame(width: max(4, g.size.width * share))
                }
            }
            .frame(height: 5)
            Text("\(Self.tokens(used)) de \(Self.tokens(limit)) no mês").font(.caption2).foregroundStyle(Theme.text3)
        }
    }

    // 190k, 20,2 mi, 20 bi: the way the desktop says it (20.2M in English).
    static func tokens(_ n: Double) -> String {
        func one(_ v: Double) -> String { v.formatted(.number.precision(.fractionLength(0...1))) }
        if n >= 1_000_000_000 { return String(localized: "\(one(n / 1_000_000_000)) bi") }
        if n >= 1_000_000 { return String(localized: "\(one(n / 1_000_000)) mi") }
        if n >= 1000 { return "\(Int(n / 1000))k" }
        return "\(Int(n))"
    }
}

/// One agent: who it is and what it's doing, a conversation a tap away; what it did this month, what
/// it may use, what it does on its own; its computer and browser.
struct AgentScreen: View {
    let agentId: String
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var editing = false
    @State private var opening = false
    @State private var routine: Routine?

    var body: some View {
        if let a = store.agent(agentId) {
            ScrollView {
                VStack(spacing: 0) {
                    hero(a)
                    VStack(alignment: .leading, spacing: 22) {
                        if let last = store.messages.values.filter({ $0.author.agentId == a.id && $0.run?.status == "done" && !$0.text.isEmpty }).max(by: { $0.at < $1.at }) {
                            Button { store.openResult(last) } label: {
                                VStack(alignment: .leading, spacing: 8) {
                                    HStack {
                                        Text("Última entrega").font(.subheadline.bold())
                                        Spacer()
                                        Text(When.ago(last.at)).font(.caption)
                                        Image(systemName: "chevron.right").font(.caption)
                                    }.foregroundStyle(Theme.actionText)
                                    Text(last.text).multilineTextAlignment(.leading).lineLimit(3).font(.callout).foregroundStyle(Theme.text2)
                                }.card()
                            }.buttonStyle(.plain)
                        }
                        if a.limit > 0 && a.used >= a.limit && store.isAdmin {
                            Button("Limite mensal atingido. Ver uso") { store.go(.usage) }
                        }
                        month(a)
                        tools(a)
                        if a.kind != "tuca" { autonomy(a) }
                        routines(a)
                        if a.computer || store.browsers[a.id] != nil {
                            VStack(alignment: .leading, spacing: 10) {
                                GroupLabel(text: String(localized: "Computador e navegador"))
                                if a.computer { ComputerCard(agent: a) }
                                BrowserCard(agent: a)
                            }
                        }
                        details(a)
                    }
                    .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 28)
                }
            }
            .background(Theme.bg)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if a.kind != "tuca" && store.isAdmin {
                    ToolbarItem(placement: .primaryAction) {
                        Button { editing = true } label: { Image(systemName: "pencil") }.accessibilityLabel(String(localized: "Editar \(a.name)"))
                    }
                }
            }
            .toolbarBackground(.hidden, for: .navigationBar)
            .sheet(isPresented: $editing) { AgentEditor(existing: a) }
            .sheet(item: $routine) { RoutineEditor(existing: $0) }
            #if DEBUG
            .onAppear { if ProcessInfo.processInfo.environment["TUCANO_EDIT"] != nil { editing = true } }
            #endif
        } else {
            // Removed while its page was open: said, and back.
            ContentUnavailableView("Esse agente não está mais no time", systemImage: "person.crop.circle.badge.xmark")
                .background(Theme.bg)
                .task { try? await Task.sleep(nanoseconds: 1_200_000_000); dismiss() }
        }
    }

    /// The agent, big, on a light of its color: alive (a drawn one follows your finger), what it's
    /// doing, and the conversation.
    private func hero(_ a: Agent) -> some View {
        let presence = store.presence(of: a.id)
        let working = presence.isWorking
        let tint = Theme.agent(a.color, custom: a.customColor)
        let status = presence == .free ? a.role : [a.role, presence.line.lowercased()].filter { !$0.isEmpty }.joined(separator: " · ")
        let asks = store.pendingApprovals.contains { $0.agentId == a.id } || store.asked.contains { $0.agentId == a.id }
        return VStack(spacing: 0) {
            Group {
                if a.inPlush {
                    DrawnAgent(agent: a, live: true, mood: working ? "thinking" : "idle", asks: asks, follow: true)
                        .padding(-9)
                        .frame(width: 100, height: 100)
                        .overlay { if working { WorkingRing(color: tint, corner: 40, width: 3).padding(-6) } }
                } else if a.isDrawn {
                    ZStack {
                        LinearGradient(colors: [tint.opacity(0.30), tint.opacity(0.12)], startPoint: .topLeading, endPoint: .bottomTrailing)
                        DrawnAgent(agent: a, live: true, mood: working ? "thinking" : "idle", follow: true).padding(9)
                    }
                    .frame(width: 100, height: 100)
                    .background(Theme.panel)
                    .clipShape(RoundedRectangle(cornerRadius: 34, style: .continuous))
                    .overlay { if working { WorkingRing(color: tint, corner: 40, width: 3).padding(-6) } }
                } else {
                    AgentFace(agent: a, size: 100)
                        .overlay { if working { WorkingRing(color: tint, corner: 40, width: 3).padding(-6) } }
                }
            }
            .shadow(color: tint.opacity(0.30), radius: 14, y: 12)
            Text(a.name).font(.display(30, .black)).foregroundStyle(Theme.text).padding(.top, 14)
            if !status.isEmpty {
                Text(status).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.agentText(a.color, custom: a.customColor))
                    .multilineTextAlignment(.center).padding(.top, 2)
            }
            Button {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                guard !opening else { return }
                opening = true
                Task {
                    if let c = await store.dm(with: a) { store.go(.chat(c)) }
                    opening = false
                }
            } label: {
                Label("Conversar", systemImage: "bubble.left.fill").font(.system(size: 16, weight: .bold)).foregroundStyle(Theme.onInk)
                    .padding(.horizontal, 26).frame(minHeight: 50)
                    .background(Theme.ink, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "Conversar com \(a.name)"))
            .padding(.top, 16)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20).padding(.top, 4).padding(.bottom, 22)
        .background {
            // Up past the top, so pulling the page down shows more of the color, not the paper.
            UnevenRoundedRectangle(bottomLeadingRadius: 36, bottomTrailingRadius: 36, style: .continuous)
                .fill(Theme.agentSoft(a.color, custom: a.customColor)).padding(.top, -600)
        }
    }

    /// Este mês: the requests it took, and how much of its limit it used.
    private func month(_ a: Agent) -> some View {
        let start = Calendar.current.dateInterval(of: .month, for: .now)?.start ?? .distantPast
        let replies = store.messages.values.filter { $0.author.agentId == a.id && $0.run != nil && $0.date >= start }.count
        let share = a.limit > 0 ? min(a.used / a.limit, 1) : 0
        return VStack(alignment: .leading, spacing: 10) {
            GroupLabel(text: String(localized: "Este mês"))
            HStack(alignment: .top, spacing: 10) {
                stat("\(replies)", replies == 1 ? String(localized: "pedido feito") : String(localized: "pedidos feitos"))
                    .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 0) {
                    if a.limit > 0 {
                        Text("\(Int((share * 100).rounded()))%").font(.display(26, .black)).foregroundStyle(Theme.text)
                        Text("do limite de \(UsageBar.tokens(a.limit))").font(.system(size: 13)).foregroundStyle(Theme.text2).lineLimit(1).minimumScaleFactor(0.85)
                        GeometryReader { g in
                            ZStack(alignment: .leading) {
                                Capsule().fill(Theme.sunk)
                                Capsule().fill(share > 0.85 ? Theme.danger : Theme.agent(a.color, custom: a.customColor)).frame(width: max(6, g.size.width * share))
                            }
                        }
                        .frame(height: 6).padding(.top, 8)
                    } else {
                        Text(UsageBar.tokens(a.used)).font(.display(26, .black)).foregroundStyle(Theme.text)
                        Text("tokens, sem limite").font(.system(size: 13)).foregroundStyle(Theme.text2)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.panel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .accessibilityElement(children: .combine)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func stat(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value).font(.display(26, .black)).foregroundStyle(Theme.text)
            Text(label).font(.system(size: 13)).foregroundStyle(Theme.text2)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    /// Pode usar: the web, its computer and browser, the connectors it was given and how.
    /// How far it goes on its own (AutonomyScreen): its level, or Settings' when it follows them.
    private func autonomy(_ a: Agent) -> some View {
        let own = a.raw["autonomy"]?.plain
        let level = own ?? store.settings.raw["autonomy"]?.plain ?? "normal"
        let always: Int = { if case .array(let x)? = a.raw["autoApprove"] { x.count } else { 0 } }()
        return VStack(alignment: .leading, spacing: 10) {
            GroupLabel(text: String(localized: "Autonomia"))
            NavigationLink { AutonomyScreen(agentId: a.id) } label: {
                HStack(spacing: 12) {
                    IconTile(systemImage: level == "free" ? "bolt.fill" : level == "careful" ? "hand.raised.fill" : "shield.lefthalf.filled", tint: Theme.actionText, fill: Theme.accentSoft, size: 32)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(own == nil ? String(localized: "\(Autonomy.label(level)) (padrão)") : Autonomy.label(level)).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text)
                        Text(always > 0 ? String(localized: "\(Autonomy.short(level)) · \(always) sempre permitidas") : Autonomy.short(level)).font(.system(size: 13)).foregroundStyle(Theme.text3)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.text3)
                }
                .frame(minHeight: 54)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    private func tools(_ a: Agent) -> some View {
        let web = a.raw["web"].map { $0 != .bool(false) } ?? true
        let grants: [(Connector, String)] = {
            guard case .object(let g)? = a.raw["grants"] else { return [] }
            return g.compactMap { id, level in
                guard let level = level.plain, level != "none", let c = store.connectors.first(where: { $0.id == id }) else { return nil }
                return (c, level)
            }
            .sorted { $0.0.name.localizedCompare($1.0.name) == .orderedAscending }
        }()
        let teal = Theme.agentText("teal"), tealSoft = Theme.agentSoft("teal")
        let canGive = store.isAdmin && a.kind != "tuca"
        return VStack(alignment: .leading, spacing: 10) {
            GroupLabel(text: String(localized: "Pode usar"))
            VStack(spacing: 0) {
                if web { tool("globe", teal, tealSoft, String(localized: "Web"), String(localized: "Liberado"), teal) }
                if a.browser { tool("safari", teal, tealSoft, String(localized: "Navegador próprio"), String(localized: "Liberado"), teal) }
                if a.computer {
                    tool("desktopcomputer", teal, tealSoft, String(localized: "Computador"), a.computerKind == "mac" ? String(localized: "Este computador") : String(localized: "Linux isolado"), teal)
                }
                ForEach(grants, id: \.0.id) { c, level in
                    let writes = level == "read_write"
                    tool(Self.icon(c.name), Theme.actionText, Theme.accentSoft, c.name, writes ? String(localized: "Lê e escreve") : String(localized: "Só lê"), writes ? Theme.actionText : teal)
                }
                if canGive {
                    Button { editing = true } label: {
                        HStack(spacing: 12) {
                            IconTile(systemImage: "plus", tint: Theme.text2, fill: Theme.chip, size: 32)
                            Text("Dar acesso a outra ferramenta").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text2)
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: 54)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                if !web && !a.browser && !a.computer && grants.isEmpty && !canGive {
                    Text("Só conversa: não usa ferramentas.").font(.system(size: 15)).foregroundStyle(Theme.text3)
                        .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 4)
            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
    }

    private func tool(_ icon: String, _ tint: Color, _ fill: Color, _ name: String, _ access: String, _ accessColor: Color) -> some View {
        HStack(spacing: 12) {
            IconTile(systemImage: icon, tint: tint, fill: fill, size: 32)
            Text(name).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text).lineLimit(1)
            Spacer(minLength: 8)
            Text(access).font(.system(size: 14, weight: .semibold)).foregroundStyle(accessColor).lineLimit(1)
        }
        .frame(minHeight: 54)
        .accessibilityElement(children: .combine)
    }

    /// A connector's picture, from its name: mail, calendar, files…
    static func icon(_ name: String) -> String {
        let n = name.lowercased()
        if n.contains("mail") { return "envelope" }
        if n.contains("calend") || n.contains("agenda") { return "calendar" }
        if n.contains("drive") || n.contains("doc") || n.contains("notion") { return "doc.text" }
        if n.contains("sheet") || n.contains("planilha") { return "tablecells" }
        if n.contains("github") || n.contains("gitlab") { return "chevron.left.forwardslash.chevron.right" }
        if n.contains("slack") || n.contains("discord") { return "number" }
        if n.contains("whatsapp") || n.contains("telegram") { return "bubble.left" }
        return "puzzlepiece.extension"
    }

    /// Faz sozinha: its routines, and when each runs next.
    @ViewBuilder private func routines(_ a: Agent) -> some View {
        let mine = store.routines.filter { $0.agentId == a.id }.sorted { ($0.nextAt ?? .infinity) < ($1.nextAt ?? .infinity) }
        if !mine.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                GroupLabel(text: a.feminine ? String(localized: "Faz sozinha") : String(localized: "Faz sozinho"))
                VStack(spacing: 8) {
                    ForEach(mine) { r in
                        Button { if store.canEdit(r) { routine = r } } label: { routineRow(r, a) }
                            .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func routineRow(_ r: Routine, _ a: Agent) -> some View {
        let when = !r.enabled ? String(localized: "Desligada") : r.nextAt.map { When.ahead($0) } ?? String(localized: "Quando acontecer")
        let place = store.conversation(r.conversationId).map { $0.isChannel ? String(localized: "\(when) · no #\($0.name)") : String(localized: "\(when) · na conversa") } ?? when
        return HStack(spacing: 12) {
            IconTile(systemImage: "clock", tint: Theme.agentText(a.color, custom: a.customColor), fill: Theme.agentSoft(a.color, custom: a.customColor), size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(r.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(r.enabled ? Theme.text : Theme.text3).lineLimit(1)
                Text(place).font(.system(size: 13)).foregroundStyle(Theme.text3).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    /// The rest: how it's called, which model thinks for it.
    private func details(_ a: Agent) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            GroupLabel(text: String(localized: "Detalhes"))
            VStack(spacing: 0) {
                info(String(localized: "Nome pra chamar"), "@\(a.handle)")
                info(String(localized: "Modelo"), a.modelId.isEmpty ? String(localized: "padrão") : Models.label(a.modelId))
            }
            .padding(.horizontal, 16).padding(.vertical, 4)
            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
    }

    private func info(_ k: String, _ v: String) -> some View {
        HStack { Text(k).foregroundStyle(Theme.text2); Spacer(); Text(v).fontWeight(.semibold).foregroundStyle(Theme.text).lineLimit(1) }
            .font(.system(size: 15))
            .frame(minHeight: 48)
            .accessibilityElement(children: .combine)
    }
}

/// The routines: on and off, and running one now.
struct RoutinesScreen: View {
    @Environment(Store.self) private var store
    @State private var editing: Routine?
    @State private var adding = false
    var body: some View {
        List {
            ForEach(store.routines.sorted { $0.name < $1.name }) { r in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        AgentFace(agent: store.agent(r.agentId), size: 28)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(r.name).font(.headline)
                            if store.isShared { Text(r.isTeams ? "do canal" : r.owner == nil || r.owner == store.you ? "sua" : "de \(store.name(ofPerson: r.owner))").font(.caption2).foregroundStyle(Theme.text3) }
                        }
                        Spacer()
                        if store.canEdit(r) {
                            Toggle("", isOn: Binding(get: { r.enabled }, set: { on in Task { await store.setEnabled(r, on) } })).labelsHidden().tint(Theme.accent)
                        }
                    }
                    Text(r.prompt).font(.subheadline).foregroundStyle(Theme.text2).lineLimit(3)
                    if let c = store.conversation(r.conversationId) {
                        Button {
                            if let message = store.timeline(c.id).last(where: { $0.author == .routine(r.id) }) {
                                store.openResult(message)
                            } else { store.go(.chat(c.id)) }
                        } label: {
                            Label([store.title(of: c), r.lastAt.map { String(localized: "Última execução · \(When.ago($0))") }].compactMap { $0 }.joined(separator: " · "), systemImage: "bubble.left")
                        }.buttonStyle(.bordered).font(.caption)
                    }
                    HStack {
                        Text(r.enabled ? (r.nextAt.map { String(localized: "Próxima: \(When.ahead($0))") } ?? String(localized: "Quando acontecer")) : String(localized: "Desligada")).font(.caption).foregroundStyle(Theme.text3)
                        Spacer()
                        if r.isTeams, let you = store.you {
                            let on = r.watchers.contains(you)
                            Button(on ? "Avisando você" : "Me avise", systemImage: on ? "bell.fill" : "bell") { Task { await store.watch(r, !on) } }.font(.caption.weight(.semibold)).buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small).tint(on ? Theme.accent : Theme.text2)
                        }
                        if store.canEdit(r) {
                            Button("Rodar agora", systemImage: "play.fill") { Task { await store.run(r) } }.font(.caption.weight(.semibold)).buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small).tint(Theme.accent)
                        }
                    }
                }
                .padding(.vertical, 6)
                .contentShape(Rectangle())
                .onTapGesture { if store.canEdit(r) { editing = r } }
                .listRowBackground(Theme.panel)
            }
            if store.routines.isEmpty {
                ContentUnavailableView("Nenhuma rotina", systemImage: "clock.arrow.circlepath", description: Text("Uma rotina pede algo a um agente em horários certos, ou quando algo novo aparece num conector.")).listRowBackground(Color.clear)
            }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("Rotinas")
        .toolbar { ToolbarItem(placement: .primaryAction) { Button("Nova", systemImage: "plus") { adding = true } } }
        .sheet(item: $editing) { RoutineEditor(existing: $0) }
        .sheet(isPresented: $adding) { RoutineEditor(existing: nil) }
    }
}

/// Every approval, decided or not.
struct ApprovalsScreen: View {
    @Environment(Store.self) private var store
    var body: some View {
        List {
            ForEach(store.approvals.sorted { $0.createdAt > $1.createdAt }) { a in
                if a.isPending {
                    ApprovalCard(approval: a).listRowBackground(Theme.panel)
                } else {
                    history(a)
                }
            }
        }
        .scrollContentBackground(.hidden).background(Theme.bg)
        .navigationTitle("Aprovações")
    }

    private func history(_ a: Approval) -> some View {
        HStack(spacing: 12) {
            AgentFace(agent: store.agent(a.agentId), size: 30)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(a.toolWords) · \(a.connectorName)").font(.subheadline.weight(.medium)).lineLimit(1)
                Text(a.outcome ?? a.why).font(.caption).foregroundStyle(Theme.text3).lineLimit(2)
            }
            Spacer()
            ApprovalStatus(approval: a)
        }
        .listRowBackground(Theme.panel)
    }
}

/// Where a tap goes, inside a tab.
enum Route: Hashable {
    case chat(String)
    case thread(String, String) // a channel's thread: the conversation, its first message
    case agent(String)
    case wiki(String)
    case wikiChange(String)
    case wikiHistory(String)
    case connector(String)
    case skill(String)
    case org // who answers to whom
    case routines, memory, approvals, connectors, wikiChanges, skills, settings, inbox, usage, wikiReview, wikiSources, wikiSchema, advanced, people

    /// A conversation or a thread: their own bottom (the composer), no tab bar.
    var isConversation: Bool {
        switch self {
        case .chat, .thread: true
        default: false
        }
    }
}
