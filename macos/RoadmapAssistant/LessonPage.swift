import SwiftUI

/// Full-page lesson, rendered natively. The lesson body and Q&A answers all go
/// through MarkdownView; the only web-rendered elements are Mermaid diagrams,
/// which have no native equivalent.
struct LessonPage: View {
    @ObservedObject var store: Store
    let topicId: String
    let title: String

    @State private var detail: TopicDetail?
    @State private var regenerating = false
    @State private var showQA = false
    @State private var pollTimer: Timer?

    var body: some View {
        HSplitView {
            lessonColumn
                .frame(minWidth: 460)

            if showQA {
                QAPanel(store: store, topicId: topicId)
                    .frame(minWidth: 300, idealWidth: 360, maxWidth: 520)
            }
        }
        .navigationTitle(title)
        .toolbar {
            ToolbarItemGroup(placement: .automatic) {
                Button { withAnimation { showQA.toggle() } } label: {
                    Label("Ask", systemImage: showQA ? "bubble.left.and.bubble.right.fill"
                                                       : "bubble.left.and.bubble.right")
                }
                .help("Ask follow-up questions about this lesson")

                Menu {
                    Button("Regenerate") { rewrite(nil) }
                    Divider()
                    ForEach(LessonFix.allCases) { fix in
                        Button { rewrite(fix.reason) } label: { Label(fix.label, systemImage: fix.icon) }
                    }
                } label: {
                    Label("Rewrite", systemImage: "arrow.triangle.2.circlepath")
                }
                .disabled(regenerating)
                .help("Regenerate this lesson — optionally telling it what to fix")
            }
        }
        .task(id: topicId) { await reload() }
        .onDisappear { pollTimer?.invalidate() }
    }

    private var lessonColumn: some View {
        ScrollView {
            Group {
                if let lesson = detail?.lesson, lesson.status == "done" {
                    VStack(alignment: .leading, spacing: 0) {
                        MarkdownView(markdown: lesson.contentMd)
                        footer(lesson)
                    }
                } else if detail?.lessonRunning == true {
                    generating
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                }
            }
            // Cap the readable width, then centre it — consistent gutters on both
            // sides whether or not the Q&A rail is open.
            .frame(maxWidth: 760, alignment: .leading)
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 56)
            .frame(maxWidth: .infinity, alignment: .center)
        }
    }

    private var generating: some View {
        VStack(spacing: 10) {
            ProgressView()
            Text("Writing the lesson…").font(.headline)
            Text("Opus 4.8 at high effort, with diagrams. This takes a few minutes.")
                .font(.callout).foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, minHeight: 340)
    }

    private func footer(_ lesson: LessonPayload) -> some View {
        Text("\(lesson.words) words · \(lesson.diagrams) diagrams · \(lesson.model)")
            .font(.caption2).foregroundStyle(.tertiary)
            .padding(.top, 26)
    }

    private func rewrite(_ feedback: String?) {
        regenerating = true
        Task {
            await store.generateLesson(topicId: topicId, feedback: feedback)
            await reload()
            regenerating = false
        }
    }

    private func reload() async {
        detail = await store.loadTopic(topicId)
        armPollIfBusy()
    }

    private func armPollIfBusy() {
        pollTimer?.invalidate()
        guard detail?.lessonRunning == true else { return }
        pollTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in
            Task { @MainActor in
                detail = await store.loadTopic(topicId)
                if detail?.lessonRunning != true { pollTimer?.invalidate() }
            }
        }
    }
}

// MARK: - Q&A rail

private struct QAPanel: View {
    @ObservedObject var store: Store
    let topicId: String

    @State private var thread: [QATurn] = []
    @State private var draft = ""
    @State private var asking = false
    @State private var pollTimer: Timer?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label("Ask about this lesson", systemImage: "sparkles")
                    .font(.caption.weight(.medium))
                Spacer()
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(.bar)

            Divider()

            if thread.isEmpty && !asking {
                VStack(spacing: 8) {
                    Image(systemName: "bubble.left.and.bubble.right")
                        .font(.title2).foregroundStyle(.tertiary)
                    Text("Stuck on something?").font(.callout.weight(.medium))
                    Text("Ask a follow-up and get an answer that builds on what you just read — with diagrams and code where they help.")
                        .font(.caption).foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .padding(24)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        ForEach(thread) { turn in
                            QATurnView(turn: turn) {
                                await store.saveQACard(qaId: turn.id)
                            }
                        }
                    }
                    .padding(12)
                }
            }

            Divider()
            composer
        }
        .background(.background)
        .task(id: topicId) { await reload() }
        .onDisappear { pollTimer?.invalidate() }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("Ask a question…", text: $draft, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...4)
                .focused($focused)
                .padding(8)
                .background(.quaternary.opacity(0.3), in: .rect(cornerRadius: 8))
                .onSubmit { Task { await send() } }

            Button { Task { await send() } } label: {
                Image(systemName: "arrow.up.circle.fill").font(.title2)
            }
            .buttonStyle(.plain)
            .foregroundStyle(canSend ? Color.accentColor : Color.secondary)
            .disabled(!canSend)
        }
        .padding(10)
    }

    private var canSend: Bool {
        !asking && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func reload() async {
        thread = await store.loadQA(topicId: topicId)
        armPollIfBusy()
    }

    private func send() async {
        let q = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        draft = ""; asking = true
        thread.append(QATurn(id: "temp-\(UUID().uuidString)", question: q, answer: "", status: "pending", error: nil))
        _ = await store.ask(topicId: topicId, question: q)
        asking = false
        await reload()
    }

    private func armPollIfBusy() {
        pollTimer?.invalidate()
        guard thread.contains(where: \.isRunning) else { return }
        pollTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { _ in
            Task { @MainActor in
                thread = await store.loadQA(topicId: topicId)
                if !thread.contains(where: \.isRunning) { pollTimer?.invalidate() }
            }
        }
    }
}

private struct QATurnView: View {
    let turn: QATurn
    var onSave: () async -> Bool

    @State private var saved = false
    @State private var saving = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 7) {
                Image(systemName: "person.circle.fill").font(.caption).foregroundStyle(.secondary)
                Text(turn.question)
                    .font(.callout.weight(.medium))
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }

            if turn.isDone {
                MarkdownView(markdown: turn.answer)
                    .font(.callout)

                // Turn a useful answer into a review card — a tap, no typing.
                Button {
                    saving = true
                    Task { saved = await onSave() || saved; saving = false }
                } label: {
                    Label(saved ? "Saved to reviews" : "Save as review card",
                          systemImage: saved ? "checkmark.circle.fill" : "plus.rectangle.on.rectangle")
                        .font(.caption)
                }
                .buttonStyle(.plain)
                .foregroundStyle(saved ? Color.green : Color.accentColor)
                .disabled(saved || saving)
            } else if turn.status == "failed" {
                Label(turn.error ?? "Couldn't answer that.", systemImage: "exclamationmark.triangle")
                    .font(.caption).foregroundStyle(Color.red)
            } else {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Text("Thinking…").font(.caption).foregroundStyle(.secondary)
                }
                .padding(.leading, 21)
            }
        }
        .padding(11)
        .background(.quaternary.opacity(0.18), in: .rect(cornerRadius: 10))
    }
}
