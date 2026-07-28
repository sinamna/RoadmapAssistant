import SwiftUI

/// One topic: status, resources, and the button that commissions a full lesson.
struct TopicPage: View {
    @ObservedObject var store: Store
    let topicId: String
    @Binding var path: NavigationPath

    @State private var topic: TopicDetail?
    @State private var pollTimer: Timer?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let t = topic {
                    header(t)
                    if let goal = t.goal, !goal.isEmpty { goalBanner(t, goal) }
                    statusPicker(t)
                    if t.masteryLevel != .none { masterySummary(t) }
                    lessonSection(t)
                    if !t.resources.isEmpty { resources(t) }
                    if let guide = t.guideMd, !guide.isEmpty, !t.hasLesson {
                        guideSection(guide)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                }
            }
            .padding(24)
            .frame(maxWidth: 860, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(topic?.title ?? "Topic")
        .toolbar {
            ToolbarItem(placement: .automatic) {
                Menu {
                    Button {
                        Task { await store.reResearchTopic(topicId: topicId); await reload() }
                    } label: {
                        Label("Re-research this topic", systemImage: "globe")
                    }
                    Button {
                        Task { await store.regenerateTopicCards(topicId: topicId) }
                    } label: {
                        Label("Regenerate review cards", systemImage: "rectangle.stack.badge.plus")
                    }
                } label: {
                    Label("Regenerate", systemImage: "arrow.triangle.2.circlepath")
                }
                .help("Re-run research or review-card generation in the background")
            }
        }
        .task(id: topicId) { await reload() }
        .onDisappear { pollTimer?.invalidate() }
    }

    private func reload() async {
        topic = await store.loadTopic(topicId)
        armPollIfBusy()
    }

    /// Poll while a lesson is being written so the page turns itself into the
    /// finished state without the user doing anything.
    private func armPollIfBusy() {
        pollTimer?.invalidate()
        guard topic?.lessonRunning == true || topic?.enrichStatus == "running" else { return }
        pollTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in
            Task { @MainActor in
                topic = await store.loadTopic(topicId)
                if topic?.lessonRunning != true { pollTimer?.invalidate() }
            }
        }
    }

    // MARK: Sections

    private func header(_ t: TopicDetail) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(t.title).font(.title2.weight(.semibold))
            if !t.blurb.isEmpty {
                Text(t.blurb).font(.callout).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    /// Ties the topic back to the goal that put it on the map — motivation stays
    /// visible instead of getting lost 30 topics deep.
    private func goalBanner(_ t: TopicDetail, _ goal: String) -> some View {
        HStack(alignment: .top, spacing: 9) {
            Image(systemName: "target").font(.caption).foregroundStyle(Color.orange)
            VStack(alignment: .leading, spacing: 2) {
                Text("WHY YOU'RE LEARNING THIS")
                    .font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)
                Text(goal).font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer()
        }
        .padding(11)
        .background(Color.orange.opacity(0.07), in: .rect(cornerRadius: 9))
    }

    /// What the review data actually says about this topic — not just the checkbox.
    private func masterySummary(_ t: TopicDetail) -> some View {
        let m = t.mastery ?? TopicMastery(cards: 0, reviewed: 0, due: 0, lapses: 0, score: nil)
        let level = t.masteryLevel
        return HStack(spacing: 10) {
            Image(systemName: level.icon).foregroundStyle(level.tint)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text("Mastery: \(level.label)").font(.caption.weight(.medium))
                    if let s = m.score { Text("\(Int(s * 100))%").font(.caption2.monospacedDigit()).foregroundStyle(.secondary) }
                }
                MasteryBar(score: m.score ?? 0, level: level).frame(maxWidth: 220)
            }
            Spacer()
            Text(m.reviewed > 0 ? "\(m.reviewed)/\(m.cards) cards studied"
                 : m.cards > 0 ? "\(m.cards) cards, none studied yet" : "no cards yet")
                .font(.caption2).foregroundStyle(.secondary)
        }
        .padding(11)
        .background(.quaternary.opacity(0.18), in: .rect(cornerRadius: 9))
    }

    private func statusPicker(_ t: TopicDetail) -> some View {
        HStack(spacing: 6) {
            ForEach(TopicStatus.allCases, id: \.self) { s in
                Button {
                    topic?.status = s
                    Task { await store.setStatus(topicId: t.id, status: s) }
                } label: {
                    HStack(spacing: 5) {
                        Circle().fill(s.tint).frame(width: 6, height: 6)
                        Text(s.label).font(.caption)
                    }
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .background(
                        t.status == s ? AnyShapeStyle(.quaternary) : AnyShapeStyle(.clear),
                        in: .rect(cornerRadius: 6)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 6)
                            .stroke(t.status == s ? s.tint.opacity(0.6) : .clear)
                    )
                }
                .buttonStyle(.plain)
            }
        }
    }

    /// The centrepiece: commission, resume, or open the full lesson.
    @ViewBuilder
    private func lessonSection(_ t: TopicDetail) -> some View {
        if t.hasLesson, let lesson = t.lesson {
            Button {
                path.append(LessonDestination(topicId: t.id, title: t.title))
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "book.pages.fill")
                        .font(.title2).foregroundStyle(Color.purple)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Read the lesson").font(.headline)
                        Text("\(lesson.words) words · \(lesson.diagrams) diagrams · \(lesson.model)")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").foregroundStyle(.tertiary)
                }
                .padding(14)
                .background(Color.purple.opacity(0.10), in: .rect(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.purple.opacity(0.35)))
                .contentShape(.rect)
            }
            .buttonStyle(.plain)

            Menu {
                Button("Regenerate") {
                    Task { await store.generateLesson(topicId: t.id); await reload() }
                }
                Divider()
                ForEach(LessonFix.allCases) { fix in
                    Button {
                        Task { await store.generateLesson(topicId: t.id, feedback: fix.reason); await reload() }
                    } label: { Label(fix.label, systemImage: fix.icon) }
                }
            } label: {
                Label("Rewrite lesson", systemImage: "arrow.triangle.2.circlepath").font(.caption)
            }
            .menuStyle(.borderlessButton)
            .fixedSize()

        } else if t.lessonRunning {
            HStack(spacing: 10) {
                ProgressView().controlSize(.small)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Writing the lesson…").font(.callout.weight(.medium))
                    Text("Opus 4.8 at high effort, with diagrams. This takes a few minutes.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
            }
            .padding(14)
            .background(Color.purple.opacity(0.08), in: .rect(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.purple.opacity(0.3)))

        } else {
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    Task { await store.generateLesson(topicId: t.id); await reload() }
                } label: {
                    Label("Generate comprehensive lesson", systemImage: "sparkles")
                        .font(.callout.weight(.medium))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                }
                .buttonStyle(.borderedProminent)
                .tint(.purple)

                Text("Writes a full visual explainer with flowcharts, sequence diagrams and charts, using Opus 4.8 at high effort. Takes a few minutes and skips the research queue.")
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)

                if let err = t.lesson?.error, t.lesson?.status == "failed" {
                    Text(err).font(.caption).foregroundStyle(Color.red).lineLimit(3)
                }
            }
        }
    }

    private func resources(_ t: TopicDetail) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text("RESOURCES")
                .font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            ForEach(t.resources) { r in
                Link(destination: URL(string: r.url) ?? RoadmapAssistant.baseURL) {
                    HStack(alignment: .top, spacing: 9) {
                        Image(systemName: r.icon)
                            .font(.caption).foregroundStyle(Color.orange)
                            .frame(width: 15)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.title).font(.callout).lineLimit(2)
                            Text([r.source, r.durationMin.map { "\($0) min" }, r.why]
                                .compactMap { $0 }
                                .filter { !$0.isEmpty }
                                .joined(separator: " · "))
                                .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                        Spacer()
                    }
                    .padding(10)
                    .background(.quaternary.opacity(0.22), in: .rect(cornerRadius: 8))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func guideSection(_ guide: String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text("STUDY NOTES")
                .font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            MarkdownView(markdown: guide)
                .font(.callout)
        }
    }
}
