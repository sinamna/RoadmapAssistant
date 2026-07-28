import SwiftUI

/// A spaced-repetition session, optionally scoped to one roadmap.
///
/// Cards come in several shapes — multiple choice, and open questions you grade
/// yourself against a model answer — so the view adapts rather than assuming a
/// flashcard with a front and a back.
struct ReviewPage: View {
    @ObservedObject var store: Store
    let roadmapId: String?
    let title: String
    /// When true, the session is scoped to the active focus plan's roadmaps.
    var focus: Bool = false

    @State private var cards: [ReviewCard] = []
    @State private var index = 0
    @State private var revealed = false
    @State private var picked: Int?
    /// Chosen options for a select-all-that-apply question.
    @State private var selected: Set<Int> = []
    @State private var reviewed = 0
    @State private var loading = true
    /// Practice = drill all cards in scope, ignoring the schedule.
    @State private var practicing = false
    @State private var confirmDelete = false

    /// How this session's scope reads in menus and confirmations.
    private var scopeNoun: String {
        focus ? "the focus plan" : (roadmapId != nil ? "this roadmap" : "everything")
    }

    /// A scoped session (roadmap or focus) can fall back to practice mode.
    private var canPractice: Bool { roadmapId != nil || focus }

    private var card: ReviewCard? { index < cards.count ? cards[index] : nil }

    /// SM-2 grades; keyboard 1–4 map to these in order.
    private let grades: [(label: String, hint: String, grade: Int, tint: Color)] = [
        ("Again", "blanked", 2, .red),
        ("Hard", "struggled", 3, .orange),
        ("Good", "got it", 4, .primary),
        ("Easy", "instant", 5, .green),
    ]

    var body: some View {
        Group {
            if loading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let card {
                session(card)
            } else {
                finished
            }
        }
        .navigationTitle("Review — \(title)")
        .toolbar {
            ToolbarItem(placement: .automatic) {
                Menu {
                    Button {
                        Task {
                            await store.regenerateReviews(roadmapId: roadmapId, focus: focus)
                            await load()
                        }
                    } label: {
                        Label("Regenerate questions", systemImage: "wand.and.stars")
                    }
                    Divider()
                    Button(role: .destructive) { confirmDelete = true } label: {
                        Label("Delete \(scopeNoun) cards", systemImage: "trash")
                    }
                } label: {
                    Label("Manage", systemImage: "ellipsis.circle")
                }
                .help("Regenerate or delete review cards for \(scopeNoun)")
            }
        }
        .confirmationDialog(
            "Delete all review cards for \(scopeNoun)?",
            isPresented: $confirmDelete, titleVisibility: .visible
        ) {
            Button("Delete cards", role: .destructive) {
                Task {
                    await store.deleteReviews(roadmapId: roadmapId, focus: focus)
                    await load()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Removes the cards and their review history. You can regenerate them anytime.")
        }
        .task(id: roadmapId) { await load() }
    }

    private func load() async {
        loading = true
        cards = await store.loadReview(roadmapId: roadmapId, focus: focus, practice: practicing)
        index = 0; revealed = false; picked = nil; selected = []; reviewed = 0
        loading = false
        // Reconcile the sidebar badge with what's actually due, so a stale count
        // that opened an empty session corrects itself immediately.
        await store.refreshCounts()
    }

    // MARK: Session

    private func session(_ card: ReviewCard) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 15) {
                    HStack {
                        Text("\(card.roadmapTitle) · \(card.topicTitle)")
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        Spacer()
                        Text("\(index + 1) / \(cards.count)")
                            .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }

                    ProgressView(value: Double(index), total: Double(max(cards.count, 1)))
                        .controlSize(.small)

                    VStack(alignment: .leading, spacing: 13) {
                        Text(card.label)
                            .font(.system(size: 9, weight: .semibold))
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(card.tint.opacity(0.16), in: .capsule)
                            .foregroundStyle(card.tint)

                        // Setup — a snippet, config or metric to reason about.
                        ForEach(Array(card.contextBlocks.enumerated()), id: \.offset) { _, block in
                            if block.isCode {
                                ScrollView(.horizontal, showsIndicators: false) {
                                    Text(block.text)
                                        .font(.system(size: 12, design: .monospaced))
                                        .textSelection(.enabled)
                                        .padding(11)
                                }
                                .background(.black.opacity(0.28), in: .rect(cornerRadius: 8))
                                .overlay(RoundedRectangle(cornerRadius: 8).stroke(.quaternary))
                            } else {
                                Text(block.text)
                                    .font(.callout).foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }

                        Text(card.front)
                            .font(.title3.weight(.medium))
                            .fixedSize(horizontal: false, vertical: true)
                            .textSelection(.enabled)

                        if card.isMultiSelect, let choices = card.choices {
                            multiSelectChoice(card, choices)
                        } else if card.isMultipleChoice, let choices = card.choices {
                            multipleChoice(card, choices)
                        } else {
                            openQuestion(card)
                        }

                        if revealed, !card.why.isEmpty {
                            Divider()
                            Label(card.why, systemImage: "lightbulb")
                                .font(.caption).foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.quaternary.opacity(0.22), in: .rect(cornerRadius: 12))
                }
                .padding(24)
                .frame(maxWidth: 780)
                .frame(maxWidth: .infinity)
            }

            if revealed { gradeBar(card) }
        }
    }

    private func multipleChoice(_ card: ReviewCard, _ choices: [String]) -> some View {
        VStack(spacing: 7) {
            ForEach(Array(choices.enumerated()), id: \.offset) { i, choice in
                Button {
                    picked = i
                    revealed = true
                } label: {
                    HStack(alignment: .top, spacing: 9) {
                        Text(String(UnicodeScalar(65 + i)!))
                            .font(.caption.monospaced()).foregroundStyle(.secondary)
                        Text(choice)
                            .fixedSize(horizontal: false, vertical: true)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                    .padding(11)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(background(for: i, card: card), in: .rect(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(border(for: i, card: card)))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(picked != nil)
            }

            if picked != nil {
                VStack(alignment: .leading, spacing: 5) {
                    Text(picked == card.answerIdx ? "Correct." : "Not quite.")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(picked == card.answerIdx ? Color.green : Color.red)
                    MarkdownView(markdown: card.back)
                        .font(.callout)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 4)
            }
        }
    }

    /// Select-all-that-apply: tick every option you think is correct, then Check.
    private func multiSelectChoice(_ card: ReviewCard, _ choices: [String]) -> some View {
        VStack(spacing: 7) {
            Text("Select all that apply")
                .font(.caption).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)

            ForEach(Array(choices.enumerated()), id: \.offset) { i, choice in
                Button {
                    if selected.contains(i) { selected.remove(i) } else { selected.insert(i) }
                } label: {
                    HStack(alignment: .top, spacing: 9) {
                        Image(systemName: msIcon(i, card))
                            .foregroundStyle(msIconColor(i, card))
                        Text(choice)
                            .fixedSize(horizontal: false, vertical: true)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                    .padding(11)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(msBackground(i, card), in: .rect(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(msBorder(i, card)))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(revealed)
            }

            if revealed {
                VStack(alignment: .leading, spacing: 5) {
                    Text(selected == card.correctSet ? "Correct." : "Not quite.")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(selected == card.correctSet ? Color.green : Color.red)
                    MarkdownView(markdown: card.back).font(.callout)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 4)
            } else {
                Button("Check") { revealed = true }
                    .buttonStyle(.bordered)
                    .disabled(selected.isEmpty)
                    .frame(maxWidth: .infinity)
                    .keyboardShortcut(.return, modifiers: [])
            }
        }
    }

    private func msIcon(_ i: Int, _ card: ReviewCard) -> String {
        if !revealed { return selected.contains(i) ? "checkmark.square.fill" : "square" }
        if card.correctSet.contains(i) { return "checkmark.square.fill" }
        return selected.contains(i) ? "xmark.square.fill" : "square"
    }

    private func msIconColor(_ i: Int, _ card: ReviewCard) -> Color {
        if !revealed { return selected.contains(i) ? Color.orange : .secondary }
        if card.correctSet.contains(i) { return .green }
        return selected.contains(i) ? .red : .secondary
    }

    private func msBackground(_ i: Int, _ card: ReviewCard) -> some ShapeStyle {
        if !revealed {
            return selected.contains(i)
                ? AnyShapeStyle(Color.orange.opacity(0.10))
                : AnyShapeStyle(.quaternary.opacity(0.2))
        }
        if card.correctSet.contains(i) { return AnyShapeStyle(Color.green.opacity(0.16)) }
        if selected.contains(i) { return AnyShapeStyle(Color.red.opacity(0.16)) }
        return AnyShapeStyle(.quaternary.opacity(0.1))
    }

    private func msBorder(_ i: Int, _ card: ReviewCard) -> Color {
        if !revealed { return selected.contains(i) ? .orange.opacity(0.5) : .clear }
        if card.correctSet.contains(i) { return .green.opacity(0.55) }
        return selected.contains(i) ? .red.opacity(0.55) : .clear
    }

    /// Open questions: answer in your head, reveal the model answer, grade honestly.
    private func openQuestion(_ card: ReviewCard) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if revealed {
                Divider()
                Text("ANSWER")
                    .font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)
                MarkdownView(markdown: card.back)
                    .font(.callout)
            } else {
                Text("Answer it in your head — or out loud — then reveal.")
                    .font(.caption).foregroundStyle(.tertiary)
                Button("Show answer") { revealed = true }
                    .buttonStyle(.bordered)
                    .keyboardShortcut(.space, modifiers: [])
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private func background(for i: Int, card: ReviewCard) -> some ShapeStyle {
        guard let picked else { return AnyShapeStyle(.quaternary.opacity(0.2)) }
        if i == card.answerIdx { return AnyShapeStyle(Color.green.opacity(0.16)) }
        if i == picked { return AnyShapeStyle(Color.red.opacity(0.16)) }
        return AnyShapeStyle(.quaternary.opacity(0.1))
    }

    private func border(for i: Int, card: ReviewCard) -> Color {
        guard let picked else { return .clear }
        if i == card.answerIdx { return .green.opacity(0.55) }
        if i == picked { return .red.opacity(0.55) }
        return .clear
    }

    private func gradeBar(_ card: ReviewCard) -> some View {
        VStack(spacing: 6) {
            Divider()
            Text(card.isMultipleChoice
                 ? "How well did you know it?"
                 : "How close was your answer?")
                .font(.caption).foregroundStyle(.secondary)
            HStack(spacing: 8) {
                ForEach(Array(grades.enumerated()), id: \.offset) { i, g in
                    Button {
                        submit(card, grade: g.grade)
                    } label: {
                        VStack(spacing: 1) {
                            Text(g.label).font(.callout.weight(.medium))
                            Text("\(i + 1) · \(g.hint)")
                                .font(.system(size: 9)).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 7)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.bordered)
                    .tint(g.tint)
                    .keyboardShortcut(KeyEquivalent(Character("\(i + 1)")), modifiers: [])
                }
            }
            .padding(.horizontal, 24).padding(.bottom, 14)
        }
        .background(.bar)
    }

    private func submit(_ card: ReviewCard, grade: Int) {
        // Grade, then refresh the sidebar/Today due counts so the badge tracks
        // the queue draining instead of showing a stale number that opens empty.
        Task {
            await store.grade(cardId: card.id, grade: grade)
            await store.refreshCounts()
        }
        revealed = false
        picked = nil
        selected = []
        reviewed += 1
        index += 1
    }

    private var finished: some View {
        ContentUnavailableView {
            Label(
                reviewed > 0 ? "\(reviewed) card\(reviewed == 1 ? "" : "s") reviewed"
                             : practicing ? "No cards here yet" : "Nothing due",
                systemImage: "checkmark.circle"
            )
        } description: {
            Text(reviewed > 0
                 ? (practicing ? "That's the whole set." : "Queue is clear. Cards come back on their own schedule.")
                 : practicing
                    ? "This scope has no cards. Generate a lesson or mark a topic done to create some."
                    : "Nothing is due right now — but you can still drill everything in this scope.")
        } actions: {
            // When nothing is due in a scoped session, offer to practice the
            // whole set rather than leaving a dead-end empty screen.
            if canPractice && !practicing && reviewed == 0 {
                Button("Practice all cards") { practicing = true; Task { await load() } }
                    .buttonStyle(.borderedProminent).tint(.orange)
            }
            Button("Check again") { practicing = false; Task { await load() } }

            // Decode/fetch diagnostic — explains an unexpectedly empty session.
            if reviewed == 0, let diag = store.lastReviewDiagnostic {
                Text(diag)
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(.tertiary)
                    .textSelection(.enabled)
                    .multilineTextAlignment(.center)
                    .padding(.top, 10)
                    .frame(maxWidth: 460)
            }
        }
    }
}
