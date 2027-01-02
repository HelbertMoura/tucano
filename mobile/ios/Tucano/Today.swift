import SwiftUI
import TucanoCore
import UIKit

/// The first tab, quiet on purpose (Hoje.dc.html): a greeting, the team at work in one line, the
/// first steps while they matter, what needs you one card at a time, and a field to ask the team.
struct TodayScreen: View {
    @Environment(Store.self) private var store
    @Environment(\.openSpeak) private var openSpeak
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Binding var openConversation: String?
    @State private var deciding: Approval?
    @State private var refusingAtStart = false
    @State private var answering: Question?
    @State private var current: String? // the card on screen, by its need's id
    @State private var busy: String? // a question being answered with one tap
    @State private var ask = ""
    @State private var selected: String?
    @State private var sending = false
    @State private var dictation = Dictation()
    @FocusState private var askFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 22) {
                    hello
                    if store.phase == .live && !store.team.isEmpty { teamLine }
                }
                if store.phase == .live { WorkSummary() }
                else if store.phase != .signedOut && !store.conversations.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Conversas recentes").font(.headline)
                        Text("Dados salvos no aparelho. As pendências serão atualizadas quando a conexão voltar.").font(.callout).foregroundStyle(Theme.text2)
                        ForEach(Array(store.recentConversations.prefix(5))) { c in
                            Button { openConversation = c.id } label: {
                                HStack {
                                    Text(store.title(of: c)).font(.subheadline.bold())
                                    Spacer()
                                    Image(systemName: "chevron.right")
                                }.padding(.vertical, 8)
                            }
                        }
                    }.card()
                }
                if !needs.isEmpty {
                    needsYou.padding(.top, 8)
                } else if !anyoneWorking && store.phase == .live {
                    allClear
                }
                if store.phase == .live { ActivityFeed(); FirstSteps() }
            }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.bg)
        .toolbar(.hidden, for: .navigationBar)
        .refreshable { await store.reload() }
        .safeAreaInset(edge: .bottom, spacing: 0) { askBar }
        // Dictation that couldn't start says why (a permission, the microphone in a call).
        .onChange(of: dictation.problem) { if let p = dictation.problem { store.problem = p; dictation.problem = nil } }
        .onDisappear { dictation.stop() }
        .animation(.spring(duration: 0.4), value: needs.map(\.id))
        .onChange(of: needs.map(\.id)) { _, ids in if current.map({ !ids.contains($0) }) ?? true { current = ids.first } }
        .onAppear { if current == nil { current = needs.first?.id } }
        .sheet(item: $deciding) { a in ApprovalSheet(approval: a, refusingAtStart: refusingAtStart) { openConversation = $0 }.environment(store) }
        .sheet(item: $answering) { q in AnswerSheet(question: q) { openConversation = $0 } }
        #if DEBUG
        // Development only: the first question's sheet, to look at it in the simulator.
        .task(id: store.asked.first?.id) { if ProcessInfo.processInfo.environment["TUCANO_ANSWER"] != nil, answering == nil, let q = store.asked.first { answering = q } }
        // And the first approval's.
        .task(id: store.pendingApprovals.first?.id) { if ProcessInfo.processInfo.environment["TUCANO_APPROVE"] != nil, deciding == nil, let a = store.pendingApprovals.first { deciding = a } }
        #endif
    }

    // MARK: the greeting

    private var hello: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide)).firstCapitalized)
                    .font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.text3)
                Text(greeting).font(.display(34, .black)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            statusPill.padding(.top, 2)
        }
    }

    @ViewBuilder private var statusPill: some View {
        let pillBorder = colorScheme == .dark ? Theme.text.opacity(0.1) : Theme.border.opacity(0.7)
        if store.phase != .live {
            let label = store.phase == .connecting ? String(localized: "Reconectando…") : String(localized: "Offline")
            HStack(spacing: 6) {
                Circle().fill(store.phase == .connecting ? Theme.accent : Theme.warn).frame(width: 7, height: 7)
                Text(label).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.text2)
            }
            .padding(.horizontal, 11).padding(.vertical, 6)
            .background(Theme.sunk, in: Capsule())
            .overlay(Capsule().strokeBorder(pillBorder, lineWidth: 1))
            .accessibilityElement(children: .combine)
        } else if store.waitingCount > 0 {
            let waitingLabel = String(localized: "\(store.waitingCount) esperando")
            NavigationLink(value: Route.inbox) {
                HStack(spacing: 6) {
                    Circle().fill(Theme.action).frame(width: 7, height: 7)
                    Text(waitingLabel).font(.system(size: 12, weight: .bold)).foregroundStyle(Theme.actionText).monospacedDigit()
                }
                .padding(.horizontal, 11).padding(.vertical, 6)
                .background(Theme.accentSoft, in: Capsule())
                .overlay(Capsule().strokeBorder(Theme.action.opacity(colorScheme == .dark ? 0.32 : 0.2), lineWidth: 1))
                .frame(minHeight: 44, alignment: .topTrailing)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(waitingLabel)
        } else {
            HStack(spacing: 6) {
                Circle().fill(Theme.good).frame(width: 7, height: 7)
                Text("Tudo em dia").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.text2)
            }
            .padding(.horizontal, 11).padding(.vertical, 6)
            .background(Theme.sunk, in: Capsule())
            .overlay(Capsule().strokeBorder(pillBorder, lineWidth: 1))
            .accessibilityElement(children: .combine)
        }
    }

    private var greeting: String {
        let h = Calendar.current.component(.hour, from: .now)
        guard let name = store.me?.firstName, !name.isEmpty else {
            return h < 12 ? String(localized: "Bom dia") : h < 18 ? String(localized: "Boa tarde") : String(localized: "Boa noite")
        }
        return h < 12 ? String(localized: "Bom dia, \(name)") : h < 18 ? String(localized: "Boa tarde, \(name)") : String(localized: "Boa noite, \(name)")
    }

    // MARK: the team, in one line

    /// Who's working first: they're the news.
    private var team: [Agent] { store.team.sorted { store.isWorking($0.id) && !store.isWorking($1.id) } }
    private var busyAgents: [Agent] { store.team.filter { store.isWorking($0.id) } }
    private var anyoneWorking: Bool { !busyAgents.isEmpty }

    private var teamLine: some View {
        let busy = busyAgents
        let statusText = busy.isEmpty ? String(localized: "Livre") : String(localized: "\(busy.count) trabalhando")
        return Button { openTeam() } label: {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    HStack(spacing: 8) {
                        ForEach(team.prefix(4)) { a in
                            let working = store.isWorking(a.id)
                            AgentFace(agent: a, size: 44, working: working).opacity(working ? 1 : 0.65)
                        }
                        if team.count > 4 {
                            Text("+\(team.count - 4)").font(.system(size: 14, weight: .bold)).foregroundStyle(Theme.text2)
                                .frame(width: 44, height: 44).background(Theme.chip, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
                        }
                    }
                    .padding(.leading, 2)
                    Spacer(minLength: 4)
                    HStack(spacing: 6) {
                        if !busy.isEmpty {
                            Circle().fill(Theme.action).frame(width: 6, height: 6)
                        }
                        Text(statusText)
                            .font(.system(size: 12, weight: busy.isEmpty ? .semibold : .bold))
                            .foregroundStyle(busy.isEmpty ? Theme.text2 : Theme.actionText)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background(busy.isEmpty ? Theme.chip : Theme.accentSoft, in: Capsule())
                }
                HStack(spacing: 8) {
                    Emphasized(text: teamSentence).font(.system(size: 14)).lineSpacing(2).multilineTextAlignment(.leading)
                        .contentTransition(.opacity)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.text3)
                }
            }
            .padding(16)
            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 26, style: .continuous)
                    .strokeBorder(colorScheme == .dark ? Theme.text.opacity(0.08) : Theme.border.opacity(0.6), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.05), radius: 10, y: 4)
            .contentShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(Emphasized.attributed(teamSentence, strong: Theme.text)))
        .accessibilityAddTraits(.isButton)
    }

    /// One sentence: who's working on what, or that the team is free.
    private var teamSentence: String {
        let busy = busyAgents
        let names = busy.map { $0.name.markdownSafe }
        switch busy.count {
        case 0: return String(localized: "Seu time está livre")
        case 1:
            if Activity.searching(store.activeRun(of: busy[0].id)) { return String(localized: "**\(names[0])** está pesquisando na web") }
            if let step = currentStep(of: busy[0]) { return String(localized: "**\(names[0])** está trabalhando · \(step)") }
            return String(localized: "**\(names[0])** está trabalhando")
        case 2: return String(localized: "**\(names[0])** e **\(names[1])** estão trabalhando")
        default: return String(localized: "**\(names[0])**, **\(names[1])** e mais \(busy.count - 2) estão trabalhando")
        }
    }

    /// What it's doing now, as its reply's steps say it ("Leu · relatorio.md"), when it says something.
    private func currentStep(of agent: Agent) -> String? {
        guard let run = store.working.first(where: { $0.author.agentId == agent.id })?.run,
              let s = run.steps.last(where: { $0.status == "running" }) ?? run.steps.last,
              !s.label.isEmpty, !s.label.contains("_"), s.label != "Pensando", s.label != "Thinking" else { return nil }
        let label = s.label.prefix(1).lowercased() + s.label.dropFirst()
        guard let detail = s.detail?.replacingOccurrences(of: "\n", with: " "), !detail.isEmpty, detail.count <= 40 else { return label.markdownSafe }
        return "\(label) \(detail)".markdownSafe
    }

    /// Into whoever's working (where they're working), or the first one's conversation.
    private func openTeam() {
        if let a = busyAgents.first, let m = store.working.first(where: { $0.author.agentId == a.id }) { openConversation = m.conversationId; return }
        guard let a = team.first else { return }
        Task { if let id = await store.dm(with: a) { openConversation = id } }
    }

    // MARK: what needs you, one card at a time

    private enum Need: Identifiable {
        case approval(Approval), proposal(InboxProposal), question(Message), ask(Question), document(WaitingDocument)
        var id: String { switch self { case .document(let d): "d" + d.id; case .approval(let a): "a" + a.id; case .proposal(let p): "p" + p.id; case .question(let m): "q" + m.id; case .ask(let q): "k" + q.id } }
    }

    // Questions first: an agent is paused until someone answers.
    private var needs: [Need] { store.asked.map(Need.ask) + store.pendingApprovals.map(Need.approval) + store.questions.map(Need.question) + store.pendingProposals.map(Need.proposal) + store.waitingDocuments.map(Need.document) }

    private var index: Int { needs.firstIndex { $0.id == current } ?? 0 }

    private var needsYou: some View {
        let all = needs
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("Precisa de você").font(.display(22, .black)).foregroundStyle(Theme.text).accessibilityAddTraits(.isHeader)
                Spacer()
                if all.count > 1 {
                    Button {
                        withAnimation(reduceMotion ? nil : .spring(duration: 0.4)) { current = all[(index + 1) % all.count].id }
                    } label: {
                        Text("\(index + 1) de \(all.count)").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.text2).monospacedDigit()
                            .padding(.horizontal, 11).padding(.vertical, 5)
                            .background(Theme.chip, in: Capsule())
                            .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(String(localized: "\(index + 1) de \(all.count), ver a próxima"))
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 0) {
                    ForEach(all) { n in
                        card(n)
                            .frame(maxHeight: .infinity, alignment: .top)
                            .padding(.horizontal, 20)
                            .containerRelativeFrame(.horizontal)
                            .id(n.id)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.paging)
            .scrollPosition(id: $current)
            .scrollClipDisabled()
            .padding(.horizontal, -20)
            if all.count > 1 {
                HStack(spacing: 0) {
                    ForEach(Array(all.enumerated()), id: \.element.id) { i, n in
                        let active = i == index
                        Button {
                            withAnimation(reduceMotion ? nil : .spring(duration: 0.35)) { current = n.id }
                        } label: {
                            Capsule()
                                .fill(active ? Theme.action : Theme.track)
                                .frame(width: active ? 20 : 7, height: 7)
                                .frame(minWidth: 44, minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(String(localized: "Ir para o item \(i + 1)"))
                        .accessibilityAddTraits(active ? .isSelected : [])
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func needCategory(_ n: Need) -> String {
        switch n {
        case .ask, .question: String(localized: "Pergunta")
        case .approval: String(localized: "Aprovação")
        case .proposal: String(localized: "Proposta")
        case .document: String(localized: "Documento")
        }
    }

    private func isHighRiskApproval(_ n: Need) -> Bool {
        guard case .approval(let a) = n else { return false }
        return classifyApprovalRisk(a).isHighRisk
    }

    @ViewBuilder private func card(_ n: Need) -> some View {
        let category = needCategory(n)
        let highRisk = isHighRiskApproval(n)
        switch n {
        case .document(let d): shell(category: category, highRisk: false) { DocumentReview(item: d) }
        case .ask(let q): questionCard(q, category: category)
        case .question(let m): legacyQuestionCard(m, category: category)
        case .proposal(let p):
            shell(category: category, highRisk: false) {
                ForwardedCard(item: p)
            }
        case .approval(let a):
            if a.isAccess || a.isConnection || a.needsFullApp {
                shell(category: category, highRisk: highRisk) { ApprovalCard(approval: a) }
            } else {
                approvalCard(a, category: category, highRisk: highRisk)
            }
        }
    }

    private func shell<Content: View>(category: String, highRisk: Bool, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(category)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.text2)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(Theme.chip, in: Capsule())
                Spacer(minLength: 4)
                if highRisk {
                    Label(String(localized: "Confirmação manual"), systemImage: "lock.shield.fill")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.danger)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(Theme.danger.opacity(colorScheme == .dark ? 0.22 : 0.12), in: Capsule())
                        .overlay(Capsule().strokeBorder(Theme.danger.opacity(0.35), lineWidth: 1))
                }
            }
            .padding(.bottom, 12)
            content()
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 30, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 30, style: .continuous)
                .strokeBorder(colorScheme == .dark ? Theme.text.opacity(0.08) : Theme.border.opacity(0.5), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.04), radius: 1, y: 1)
        .shadow(color: .black.opacity(0.07), radius: 16, y: 10)
    }

    private func who(_ agentId: String?, _ sentence: String) -> some View {
        HStack(spacing: 10) {
            AgentFace(agent: store.agent(agentId), size: 34)
            Emphasized(text: sentence).font(.system(size: 14)).lineLimit(2)
        }
    }

    private func agentName(_ id: String?) -> String { (store.agent(id)?.name ?? String(localized: "Um agente")).markdownSafe }

    private func big(_ text: String) -> some View {
        Text(text).font(.display(22, .heavy)).foregroundStyle(Theme.text).lineSpacing(2).lineLimit(7)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, 14)
    }

    private func inkButton(_ title: String, disabled: Bool = false, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.onInk).multilineTextAlignment(.center)
                .padding(.horizontal, 16).frame(maxWidth: .infinity, minHeight: 48).background(Theme.ink, in: Capsule())
        }
        .buttonStyle(.plain).disabled(disabled).opacity(disabled ? 0.6 : 1)
    }

    private func softButton(_ title: String, color: Color = Theme.text, disabled: Bool = false, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(color)
                .padding(.horizontal, 16).frame(maxWidth: .infinity, minHeight: 48).background(Theme.chip, in: Capsule())
        }
        .buttonStyle(.plain).disabled(disabled)
    }

    private func questionCard(_ q: Question, category: String) -> some View {
        let name = agentName(q.agentId)
        let parts = q.decisions.isEmpty ? QuickAnswers.split(q.text) : (question: q.headline, options: [String]())
        // One choice asked with options: each one answers with a tap; anything more opens the card.
        let one = q.decisions.count == 1 && q.decisions[0].kind == .single ? q.decisions[0].options ?? [] : []
        return shell(category: category, highRisk: false) {
            who(q.agentId, q.needsConfirm ? String(localized: "**\(name)** quer perguntar a \(store.name(ofPerson: q.askedTo))") : String(localized: "**\(name)** pergunta"))
            big(plain(parts.question))
            VStack(spacing: 8) {
                if q.needsConfirm {
                    inkButton(String(localized: "Pode perguntar"), disabled: busy == q.id) { confirm(q, true) }
                    softButton(String(localized: "Não"), disabled: busy == q.id) { confirm(q, false) }
                } else if !one.isEmpty {
                    ForEach(Array(one.enumerated()), id: \.offset) { i, o in inkButton(o.label, disabled: busy == q.id) { choose(q, i) } }
                    softButton(String(localized: "Responder do meu jeito")) { answering = q }
                } else if !q.decisions.isEmpty {
                    inkButton(String(localized: "Responder")) { answering = q }
                } else if !parts.options.isEmpty {
                    ForEach(parts.options, id: \.self) { o in inkButton(o, disabled: busy == q.id) { answer(q, o) } }
                    softButton(String(localized: "Responder do meu jeito")) { answering = q }
                } else {
                    inkButton(String(localized: "Responder")) { answering = q }
                    if let c = q.conversationId, store.conversation(c) != nil {
                        softButton(String(localized: "Abrir a conversa")) { openConversation = c }
                    }
                }
            }
            .padding(.top, 18)
        }
    }

    private func legacyQuestionCard(_ m: Message, category: String) -> some View {
        shell(category: category, highRisk: false) {
            who(m.author.agentId, String(localized: "**\(agentName(m.author.agentId))** pergunta"))
            big(plain(m.run?.question ?? m.text))
            inkButton(String(localized: "Responder")) { openConversation = m.conversationId }.padding(.top, 18)
        }
    }

    private func approvalCard(_ a: Approval, category: String, highRisk: Bool) -> some View {
        let name = store.agent(a.agentId)?.name ?? String(localized: "Um agente")
        return shell(category: category, highRisk: highRisk) {
            who(a.agentId, String(localized: "**\(name.markdownSafe)** pede sua aprovação"))
            big(String(localized: "\(name) quer \(a.toolWords)"))
            if !a.why.isEmpty {
                Text(a.why).font(.system(size: 15)).foregroundStyle(Theme.text2).lineLimit(3).padding(.top, 6)
            }
            VStack(spacing: 8) {
                inkButton(String(localized: "Ver e aprovar")) { refusingAtStart = false; deciding = a }
                softButton(String(localized: "Recusar"), color: Theme.danger) { refusingAtStart = true; deciding = a }
            }
            .padding(.top, 18)
        }
    }

    private func answer(_ q: Question, _ text: String) {
        busy = q.id
        Task {
            do { try await store.answer(q, text); UINotificationFeedbackGenerator().notificationOccurred(.success) } catch { store.problem = error.localizedDescription }
            busy = nil
        }
    }

    /// The one decision's option, sent as the answer (the card's way: kept, then sent).
    private func choose(_ q: Question, _ option: Int) {
        busy = q.id
        Task {
            do {
                try await store.answerDecision(q.id, 0, Answer(chosen: [option]))
                try await store.submitDecisions(q.id)
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            } catch { store.problem = error.localizedDescription }
            busy = nil
        }
    }

    private func confirm(_ q: Question, _ ok: Bool) {
        busy = q.id
        Task {
            do { try await store.confirm(q, ok) } catch { store.problem = error.localizedDescription }
            busy = nil
        }
    }

    // MARK: nothing to do

    private var allClear: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                Image(systemName: "checkmark").font(.system(size: 14, weight: .heavy)).foregroundStyle(Theme.good)
                    .frame(width: 34, height: 34).background(Theme.good.opacity(0.14), in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text("Tudo em dia").font(.system(size: 16, weight: .bold)).foregroundStyle(Theme.text)
                    Text("Nada precisa de você agora").font(.system(size: 14)).foregroundStyle(Theme.text2)
                }
            }
            Button {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                openSpeak()
            } label: {
                Label("Peça falando", systemImage: "mic.fill")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(Theme.action, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "Peça falando"))
            .accessibilityHint(String(localized: "Abre o comando por voz para falar com um agente"))
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 26, style: .continuous)
                .strokeBorder(colorScheme == .dark ? Theme.text.opacity(0.08) : Theme.border.opacity(0.6), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.05), radius: 10, y: 4)
    }

    // MARK: asking the team

    private var askBar: some View {
        let empty = ask.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(spacing: 2) {
            if askFocused || !empty {
                Menu {
                    ForEach(store.team) { a in Button(a.name) { choose("@" + a.id) } }
                    ForEach(channels) { c in Button("#" + c.name) { choose("#" + c.id) } }
                } label: {
                    Label(destinationLabel, systemImage: "chevron.down.circle").font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.accent).frame(minHeight: 40).lineLimit(2)
                }.disabled(sending)
            }
            HStack(spacing: 8) {
            TextField(dictation.listening ? String(localized: "Ouvindo…") : askPlaceholder, text: $ask)
                .font(.system(size: 16)).foregroundStyle(Theme.text)
                .focused($askFocused)
                .submitLabel(.send)
                .onSubmit(send)
                .disabled(sending)
                .frame(minHeight: 40)
            if empty {
                if dictation.listening {
                    Button { dictation.stop() } label: {
                        Image(systemName: "stop.fill").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                            .frame(width: 40, height: 40).background(Theme.danger, in: Circle())
                            .symbolEffect(.pulse, isActive: !reduceMotion)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(String(localized: "Parar de ditar"))
                } else {
                    Image(systemName: "mic.fill").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                        .frame(width: 40, height: 40).background(Theme.action, in: Circle())
                        .shadow(color: Theme.action.opacity(0.24), radius: 6, y: 2)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Circle())
                        .onTapGesture {
                            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                            openSpeak()
                        }
                        .onLongPressGesture(minimumDuration: 0.45) {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            dictation.toggle { ask = $0 }
                        }
                        .accessibilityElement()
                        .accessibilityAddTraits(.isButton)
                        .accessibilityLabel(String(localized: "Peça falando"))
                        .accessibilityHint(String(localized: "Toque para pedir falando ou segure para ditar aqui"))
                        .accessibilityAction { openSpeak() }
                        .accessibilityAction(named: String(localized: "Ditar")) { dictation.toggle { ask = $0 } }
                }
            } else {
                Button(action: send) {
                    Group {
                        if sending { ProgressView().tint(.white) } else { Image(systemName: "arrow.up").font(.system(size: 17, weight: .bold)) }
                    }
                    .foregroundStyle(.white).frame(width: 40, height: 40).background(Theme.action, in: Circle())
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Circle())
                }
                .disabled(sending)
                .accessibilityLabel(String(localized: "Enviar"))
                .transition(.scale.combined(with: .opacity))
            }
        }
        .padding(.leading, 18).padding(.trailing, 5)
        .frame(minHeight: 54)
        .background(Theme.panel, in: Capsule())
        .overlay(
            Capsule()
                .strokeBorder(colorScheme == .dark ? Theme.text.opacity(0.1) : Theme.border.opacity(0.7), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.05), radius: 1, y: 1)
        .shadow(color: .black.opacity(0.11), radius: 14, y: 8)
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, askFocused ? 8 : 0)
        .background(alignment: .bottom) {
            LinearGradient(colors: [Theme.bg.opacity(0), Theme.bg], startPoint: .top, endPoint: .center).padding(.top, -24).ignoresSafeArea(edges: .bottom)
        }
        .animation(.spring(duration: 0.25), value: empty)
    }

    private var askPlaceholder: String {
        store.team.count == 1 ? String(localized: "Peça algo pra \(store.team[0].name)…") : String(localized: "Peça algo ao time…")
    }

    private func send() {
        let text = ask.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !sending else { return }
        if dictation.listening { dictation.stop() }
        let target = requestTarget
        if case .invalid = target { store.problem = destinationLabel; return }
        sending = true
        Task {
            if let id = await destination(target) {
                if await store.send(text, to: id) {
                    ask = ""
                    askFocused = false
                    openConversation = id
                }
            } else {
                store.problem = String(localized: "Não achei uma conversa pra mandar o pedido.")
            }
            sending = false
        }
    }

    private var channels: [Conversation] {
        store.conversations.filter { c in c.isChannel && c.members.contains { id in store.team.contains { $0.id == id } } }
    }
    private var requestTarget: RequestTarget {
        .resolve(ask, selected: selected, team: store.team, channels: channels)
    }
    private var destinationLabel: String {
        let name: String
        switch requestTarget {
        case .invalid: return String(localized: "Menção inválida. Escolha o destino")
        case .agent(let id): name = store.agent(id)?.name ?? ""
        case .channel(let id): name = "#" + (store.conversation(id)?.name ?? "")
        case .assistant: name = "Tuca"
        }
        return String(localized: "Enviar para \(name)")
    }
    private func choose(_ value: String) {
        selected = value
        let text = ask.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("@") {
            ask = text.replacingOccurrences(of: #"^@[^\s,:;!?]*[,:;!?]?\s*"#, with: "", options: .regularExpression)
        }
    }
    private func destination(_ target: RequestTarget) async -> String? {
        switch target {
        case .channel(let id): return id
        case .agent(let id):
            guard let a = store.agent(id) else { return nil }
            return await store.dm(with: a)
        case .invalid: return nil
        case .assistant: return try? await store.tuca()
        }
    }

    private func plain(_ md: String) -> String {
        md.replacingOccurrences(of: #"[*_`#>\[\]]"#, with: "", options: .regularExpression).replacingOccurrences(of: #"\(https?://[^)]+\)"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\s*\n+\s*"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// A question that ends in a short list of choices ("- Lançar o app / - Contratar"): the choices
/// become one-tap answers, the rest is the question.
enum QuickAnswers {
    static func split(_ text: String) -> (question: String, options: [String]) {
        var lines = text.components(separatedBy: "\n")
        while let last = lines.last, last.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeLast() }
        var options: [String] = []
        while let last = lines.last, let o = option(last) { options.insert(o, at: 0); lines.removeLast() }
        let question = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        guard (2...4).contains(options.count), !question.isEmpty, options.allSatisfy({ $0.count <= 48 }) else { return (text, []) }
        return (question, options)
    }

    /// "- x", "* x", "• x", "1. x", "1) x", "a) x" → "x".
    private static func option(_ line: String) -> String? {
        let t = line.trimmingCharacters(in: .whitespaces)
        guard let r = t.range(of: #"^([-*•]|\d{1,2}[.)]|[a-dA-D]\))\s+"#, options: .regularExpression) else { return nil }
        let o = String(t[r.upperBound...]).replacingOccurrences(of: #"[*_`]"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return o.isEmpty ? nil : o
    }
}

/// Everything that needs you, in full: each approval to decide here, each question to answer in its conversation.
struct InboxScreen: View {
    @Environment(Store.self) private var store
    @State private var answering: Question?
    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                ForEach(store.asked) { q in
                    Button { answering = q } label: { AskedRow(question: q).card() }.buttonStyle(.plain)
                }
                ForEach(store.waitingDocuments) { DocumentReview(item: $0).card() }
                ForEach(store.pendingApprovals) { ApprovalCard(approval: $0) }
                ForEach(store.pendingProposals) { ForwardedCard(item: $0) }
                ForEach(store.questions) { m in
                    let a = store.agent(m.author.agentId)
                    NavigationLink(value: Route.chat(m.conversationId)) {
                        HStack(alignment: .top, spacing: 12) {
                            AgentFace(agent: a, size: 32)
                            VStack(alignment: .leading, spacing: 4) {
                                Text("\(a?.name ?? String(localized: "Um agente")) perguntou").font(.subheadline.weight(.semibold))
                                Text(m.run?.question ?? m.text).font(.callout).foregroundStyle(Theme.text).lineLimit(5).multilineTextAlignment(.leading)
                                Text("Responder").font(.caption.weight(.semibold)).foregroundStyle(Theme.accent)
                            }
                            Spacer(minLength: 0)
                        }
                        .card()
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(20)
            .animation(.spring(duration: 0.35), value: store.approvals)
        }
        .background(Theme.bg)
        .navigationTitle("Precisa de você")
        .sheet(item: $answering) { q in AnswerSheet(question: q) { store.go(.chat($0)) } }
    }
}

struct RoutineLine: View {
    let routine: Routine
    @Environment(Store.self) private var store
    var body: some View {
        HStack(spacing: 12) {
            AgentFace(agent: store.agent(routine.agentId), size: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(routine.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(routine.nextAt.map { When.ahead($0) } ?? (routine.trigger != nil ? String(localized: "quando acontecer") : String(localized: "desligada"))).font(.caption).foregroundStyle(Theme.text3)
            }
            Spacer()
        }
        .padding(12)
    }
}

extension String {
    func ifEmpty(_ fallback: String) -> String { isEmpty ? fallback : self }
    var firstCapitalized: String { prefix(1).uppercased() + dropFirst() }
}
