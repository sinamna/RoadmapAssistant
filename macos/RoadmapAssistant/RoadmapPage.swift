import SwiftUI

struct RoadmapPage: View {
    @ObservedObject var store: Store
    let roadmapId: String
    @Binding var path: NavigationPath

    @AppStorage("roadmap-assistant.view") private var mode = "list"
    @State private var exporting = false
    @State private var showExtend = false

    private func export(_ format: String, ext: String) {
        exporting = true
        Task {
            guard let (name, data) = await store.exportRoadmap(roadmapId: roadmapId, format: format) else {
                exporting = false; return
            }
            await MainActor.run {
                let panel = NSSavePanel()
                panel.nameFieldStringValue = name
                panel.canCreateDirectories = true
                if panel.runModal() == .OK, let url = panel.url {
                    try? data.write(to: url)
                }
                exporting = false
            }
        }
    }

    var body: some View {
        Group {
            if store.loadingDetail && store.detail?.roadmap.id != roadmapId {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let detail = store.detail, detail.roadmap.id == roadmapId {
                if mode == "graph" {
                    RoadmapGraph(detail: detail) { topic in path.append(topic) }
                } else {
                    RoadmapList(store: store, detail: detail, path: $path)
                }
            } else {
                ContentUnavailableView("Nothing here yet", systemImage: "map")
            }
        }
        .navigationTitle(store.detail?.roadmap.title ?? "Roadmap")
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker("View", selection: $mode) {
                    Text("List").tag("list")
                    Text("Graph").tag("graph")
                }
                .pickerStyle(.segmented)
                .frame(width: 150)
            }
            ToolbarItem(placement: .automatic) {
                Button { showExtend = true } label: {
                    Label("Extend", systemImage: "plus.rectangle.on.rectangle")
                }
                .help("Add new phases without changing existing ones")
            }
            ToolbarItem(placement: .automatic) {
                Menu {
                    Button {
                        Task { await store.regenerateCards(roadmapId: roadmapId) }
                    } label: {
                        Label("All review cards", systemImage: "rectangle.stack.badge.plus")
                    }
                    Divider()
                    Button {
                        Task { await store.reResearchRoadmap(roadmapId: roadmapId) }
                    } label: {
                        Label("Re-research all topics", systemImage: "globe")
                    }
                } label: {
                    Label("Regenerate", systemImage: "arrow.triangle.2.circlepath")
                }
                .help("Regenerate review cards or re-research topics (runs in the background)")
            }
            ToolbarItem(placement: .automatic) {
                Menu {
                    Button("Markdown (.md)") { export("markdown", ext: "md") }
                    Button("Obsidian vault (.zip)") { export("obsidian", ext: "zip") }
                    Button("Anki import (.txt)") { export("anki", ext: "txt") }
                } label: {
                    Label("Export", systemImage: "square.and.arrow.up")
                }
                .help("Export this roadmap")
            }
        }
        .task(id: roadmapId) {
            await store.loadDetail(roadmapId)
            store.watchDetail(roadmapId)
        }
        .onDisappear { store.stopWatching() }
        .sheet(isPresented: $showExtend) {
            ExtendSheet(
                roadmapId: roadmapId,
                roadmapTitle: store.detail?.roadmap.title ?? "roadmap"
            ) {
                await store.loadDetail(roadmapId, showSpinner: false)
            }
        }
    }
}

// MARK: - List

private struct RoadmapList: View {
    @ObservedObject var store: Store
    let detail: RoadmapDetail
    @Binding var path: NavigationPath

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 26) {
                if !detail.roadmap.summary.isEmpty {
                    Text(detail.roadmap.summary)
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }

                ForEach(detail.phases) { phase in
                    phaseSection(phase)
                }
            }
            // Cap the content width FIRST, then pad — so the left and right
            // gutters stay symmetric instead of the cap clipping one side.
            .frame(maxWidth: 860, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 22)
            .padding(.bottom, 44)
            .frame(maxWidth: .infinity, alignment: .center)
        }
    }

    private func phaseSection(_ phase: Phase) -> some View {
        let topics = detail.topics(inPhase: phase.id)
        let done = topics.filter { $0.status == .done }.count

        return VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 9) {
                Text(String(format: "%02d", phase.idx + 1))
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .foregroundStyle(Color.orange)
                Text(phase.title).font(.headline)
                ProgressView(value: topics.isEmpty ? 0 : Double(done) / Double(topics.count))
                    .controlSize(.small).frame(width: 90)
                Text("\(done)/\(topics.count)")
                    .font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
            }

            if !phase.summary.isEmpty {
                Text(phase.summary)
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            ForEach(topics) { topic in
                TopicRow(
                    topic: topic,
                    onStatus: { newStatus in
                        Task { await store.setStatus(topicId: topic.id, status: newStatus) }
                    },
                    onOpen: { path.append(topic) }
                )
            }

            if let project = detail.project(forPhase: phase.id) {
                ProjectCard(project: project) { taskId, done in
                    Task { await store.toggleProjectTask(taskId, done: done) }
                }
            }
        }
    }
}

/// One topic. Lessons are visually distinct — a purple accent and a badge — so
/// the rows carrying the most material stand out from the rest.
private struct TopicRow: View {
    let topic: Topic
    var onStatus: (TopicStatus) -> Void
    var onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: 10) {
                Toggle("", isOn: Binding(
                    get: { topic.status == .done },
                    set: { onStatus($0 ? .done : .todo) }
                ))
                .toggleStyle(.checkbox)
                .labelsHidden()

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(topic.title)
                            .font(.callout.weight(topic.hasLesson ? .semibold : .regular))
                            .strikethrough(topic.status == .done || topic.status == .skip)
                            .foregroundStyle(topic.status == .done ? .secondary : .primary)

                        if topic.hasLesson {
                            Label("\(topic.lessonDiagrams)", systemImage: "chart.xyaxis.line")
                                .font(.system(size: 9, weight: .semibold))
                                .padding(.horizontal, 5).padding(.vertical, 1.5)
                                .background(Color.purple.opacity(0.18), in: .capsule)
                                .foregroundStyle(Color.purple)
                                .help("Full lesson with \(topic.lessonDiagrams) diagrams")
                        } else if topic.lessonInProgress {
                            Label("writing…", systemImage: "sparkles")
                                .font(.system(size: 9))
                                .foregroundStyle(Color.purple)
                        }

                        if topic.isOptional {
                            Text("optional")
                                .font(.system(size: 9))
                                .padding(.horizontal, 4).padding(.vertical, 1)
                                .overlay(Capsule().stroke(.quaternary))
                                .foregroundStyle(.secondary)
                        }
                    }

                    if !topic.blurb.isEmpty {
                        Text(topic.blurb).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    }
                }

                Spacer(minLength: 8)

                // Real understanding, from review performance — a done checkbox
                // and a solid bar are different claims.
                if topic.masteryLevel != .none {
                    MasteryBar(score: topic.mastery?.score ?? 0, level: topic.masteryLevel)
                        .frame(width: 38)
                        .help("Mastery: \(topic.masteryLevel.label)")
                }

                Text(topic.isResearching ? "···" : "\(topic.resourceCount)")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.tertiary)
                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 11).padding(.vertical, 9)
            .background(.quaternary.opacity(0.22), in: .rect(cornerRadius: 8))
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(topic.hasLesson ? Color.purple.opacity(0.5) : .clear, lineWidth: 1)
            )
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}
