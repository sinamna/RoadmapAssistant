import SwiftUI

enum SidebarTab: String, CaseIterable {
    case roadmaps, reviews, focus

    var label: String { rawValue.capitalized }
    var icon: String {
        switch self {
        case .roadmaps: "map"
        case .reviews: "rectangle.on.rectangle"
        case .focus: "scope"
        }
    }
}

/// Root of the main window: a two-tab sidebar and a detail column that pushes
/// topic and lesson pages.
struct ContentView: View {
    @EnvironmentObject private var model: AppModel
    @StateObject private var store = Store()

    @Environment(\.scenePhase) private var scenePhase

    @State private var tab: SidebarTab = .roadmaps
    @State private var selection: Route? = .today
    @State private var path = NavigationPath()
    @State private var showingNew = false

    var body: some View {
        NavigationSplitView {
            sidebar
                .navigationSplitViewColumnWidth(min: 220, ideal: 250, max: 330)
        } detail: {
            NavigationStack(path: $path) {
                detailRoot
                    .navigationDestination(for: Topic.self) { topic in
                        TopicPage(store: store, topicId: topic.id, path: $path)
                    }
                    .navigationDestination(for: TopicRef.self) { ref in
                        TopicPage(store: store, topicId: ref.id, path: $path)
                    }
                    .navigationDestination(for: LessonDestination.self) { dest in
                        LessonPage(store: store, topicId: dest.topicId, title: dest.title)
                    }
            }
        }
        .task {
            await store.loadRoadmaps()
            await store.refreshFocus()
        }
        .onChange(of: scenePhase) { _, phase in
            // Reconcile due counts when the window comes back to the foreground.
            if phase == .active { Task { await store.refreshCounts() } }
        }
        .onChange(of: selection) { _, _ in path = NavigationPath() }
        .sheet(isPresented: $showingNew) {
            NewRoadmapSheet { newId in
                await store.loadRoadmaps()
                tab = .roadmaps
                selection = .roadmap(newId)
            }
        }
    }

    // MARK: Sidebar

    private var sidebar: some View {
        VStack(spacing: 0) {
            Button {
                selection = .today
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "sun.max.fill")
                        .foregroundStyle(selection == .today ? Color.orange : .secondary)
                    Text("Today").font(.callout.weight(.medium))
                    Spacer()
                    let due = store.roadmaps.reduce(0) { $0 + $1.due }
                    if due > 0 { CountBadge(due) }
                }
                .padding(.horizontal, 11).padding(.vertical, 7)
                .background(
                    selection == .today ? AnyShapeStyle(.quaternary) : AnyShapeStyle(.clear),
                    in: .rect(cornerRadius: 7)
                )
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 9).padding(.top, 9).padding(.bottom, 4)

            Picker("", selection: $tab) {
                ForEach(SidebarTab.allCases, id: \.self) { t in
                    Label(t.label, systemImage: t.icon).tag(t)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(.horizontal, 9)
            .padding(.top, 9)
            .padding(.bottom, 7)

            Divider()

            Group {
                switch tab {
                case .roadmaps: roadmapsList
                case .reviews: reviewsList
                case .focus: focusList
                }
            }

            Divider()
            statusFooter
        }
    }

    private var roadmapsList: some View {
        List(selection: $selection) {
            ForEach(store.roadmaps) { r in
                VStack(alignment: .leading, spacing: 4) {
                    Text(r.title).font(.callout.weight(.medium)).lineLimit(2)
                    HStack(spacing: 6) {
                        ProgressView(value: r.fraction)
                            .controlSize(.small).frame(maxWidth: .infinity)
                        Text("\(r.done)/\(r.total)")
                            .font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 3)
                .tag(Route.roadmap(r.id))
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom) {
            Button {
                showingNew = true
            } label: {
                Label("New roadmap", systemImage: "plus")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 5)
            }
            .buttonStyle(.borderedProminent)
            .tint(.orange)
            .padding(10)
        }
    }

    /// Reviews get their own tab rather than a cramped row under each roadmap.
    private var reviewsList: some View {
        List(selection: $selection) {
            let total = store.roadmaps.reduce(0) { $0 + $1.due }

            Section {
                reviewRow(title: "All roadmaps", due: total, icon: "tray.full")
                    .tag(Route.review(nil))
            }

            Section("By roadmap") {
                ForEach(store.roadmaps) { r in
                    reviewRow(title: r.title, due: r.due, icon: "rectangle.on.rectangle")
                        .tag(Route.review(r.id))
                }
            }
        }
        .listStyle(.sidebar)
    }

    private func reviewRow(title: String, due: Int, icon: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon)
                .font(.caption)
                .foregroundStyle(due > 0 ? Color.orange : Color.secondary)
                .frame(width: 16)
            Text(title).font(.callout).lineLimit(2)
            Spacer()
            if due > 0 {
                CountBadge(due)
            } else {
                Text("—").font(.caption2).foregroundStyle(.tertiary)
            }
        }
        .padding(.vertical, 2)
    }

    /// Focus plans live here alongside Roadmaps and Reviews: switch the active
    /// plan, or create/edit one. The active plan drives the Today screen.
    private var focusList: some View {
        List {
            if let plans = store.focus?.plans, !plans.isEmpty {
                Section("Plans") {
                    ForEach(plans) { plan in focusRow(plan) }
                }
            } else {
                ContentUnavailableView {
                    Label("No focus plans", systemImage: "scope")
                } description: {
                    Text("Create one to get a daily set of topics and their reviews.")
                }
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom) {
            Button { selection = .focusPlan(nil) } label: {
                Label("New focus plan", systemImage: "plus")
                    .frame(maxWidth: .infinity).padding(.vertical, 5)
            }
            .buttonStyle(.borderedProminent).tint(.orange).padding(10)
        }
    }

    private func focusRow(_ plan: FocusPlanSummary) -> some View {
        let isOpen = selection == .focusPlan(plan.id)
        return HStack(spacing: 8) {
            // The tick — and only the tick — switches which plan is active.
            Button {
                Task { await store.selectFocus(id: plan.id) }
            } label: {
                Image(systemName: plan.active ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(plan.active ? Color.orange : .secondary)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .help(plan.active ? "Active plan" : "Make this the active plan")

            // The title opens the plan's settings in the detail panel.
            Button {
                selection = .focusPlan(plan.id)
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(plan.displayName).font(.callout.weight(.medium)).lineLimit(1)
                    Text("\(plan.roadmaps.count) roadmap\(plan.roadmaps.count == 1 ? "" : "s") · \(plan.topicsPerDay)/day · \(plan.overallDone)/\(plan.overallTotal)")
                        .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 3)
        .listRowBackground(isOpen ? Color.secondary.opacity(0.15) : Color.clear)
    }

    private var statusFooter: some View {
        HStack(spacing: 6) {
            let routing = model.snapshot.routing
            Image(systemName: routing.active ? "lock.fill" : "exclamationmark.triangle.fill")
                .font(.system(size: 9))
                .foregroundStyle(routing.active ? Color.green : Color.orange)
            Text(routing.active ? "Proxied" : "Not proxied")
                .font(.system(size: 10)).foregroundStyle(.secondary)

            SettingsLink {
                Image(systemName: "gearshape")
                    .font(.system(size: 10)).foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .help("Settings — models, API key, research budget")

            Spacer()

            let research = model.snapshot.research
            if let u = research.utilization {
                Text("\(Int(u))%")
                    .font(.system(size: 10).monospacedDigit())
                    .foregroundStyle(research.paused ? Color.red : .secondary)
            }
            if research.paused {
                Image(systemName: "pause.circle.fill")
                    .font(.system(size: 9)).foregroundStyle(Color.red)
                    .help(research.message ?? "Research stopped")
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 7)
        .background(.bar)
    }

    // MARK: Detail

    @ViewBuilder
    private var detailRoot: some View {
        switch selection {
        case .today:
            TodayView(
                store: store,
                path: $path,
                onOpenReview: { selection = .review(nil) },
                onOpenRoadmap: { id in tab = .roadmaps; selection = .roadmap(id) },
                onOpenFocusReview: { selection = .focusReview },
                onManageFocus: { tab = .focus }
            )
        case .focusReview:
            ReviewPage(store: store, roadmapId: nil, title: "Focus", focus: true)
        case .focusPlan(let id):
            FocusPlanDetail(store: store, planId: id) {
                // After save/delete, land on Today (a new plan becomes active there).
                selection = .today
            }
            .id(id ?? "new")
        case .roadmap(let id):
            RoadmapPage(store: store, roadmapId: id, path: $path)
        case .review(let scope):
            ReviewPage(
                store: store,
                roadmapId: scope,
                title: scope.flatMap { id in store.roadmaps.first { $0.id == id }?.title }
                    ?? "All roadmaps"
            )
        case nil:
            ContentUnavailableView {
                Label("Nothing selected", systemImage: "sidebar.left")
            } description: {
                Text("Pick a roadmap, or create one.")
            } actions: {
                Button("New roadmap") { showingNew = true }
            }
        }
    }
}

/// Distinguishes a lesson push from a topic push in the navigation stack.
struct LessonDestination: Hashable {
    var topicId: String
    var title: String
}

struct CountBadge: View {
    let value: Int
    init(_ value: Int) { self.value = value }

    var body: some View {
        Text("\(value)")
            .font(.system(size: 10, weight: .semibold).monospacedDigit())
            .padding(.horizontal, 5).padding(.vertical, 1)
            .background(Color.orange, in: .capsule)
            .foregroundStyle(.black)
    }
}
