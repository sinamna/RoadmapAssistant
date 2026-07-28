import SwiftUI

/// The daily landing screen: what to do today, assembled server-side into one
/// session — reviews that are due, the next topic to learn, topics that have
/// gone shaky, and a project worth pushing on. One obvious place to start beats
/// a wall of roadmaps.
struct TodayView: View {
    @ObservedObject var store: Store
    @Binding var path: NavigationPath
    var onOpenReview: () -> Void
    var onOpenRoadmap: (String) -> Void
    var onOpenFocusReview: () -> Void
    /// Jump to the Focus section in the sidebar to manage plans.
    var onManageFocus: () -> Void

    @State private var session: TodaySession?
    @State private var loading = true

    private var focus: FocusToday? { store.focus?.today }
    private var focusPlanCount: Int { store.focus?.plans.count ?? 0 }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                if loading && session == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                } else if let s = session {
                    focusSection
                    reviewCard(s)
                    if let next = s.nextTopic { nextTopicCard(next) }
                    if let project = s.project { projectCard(project) }
                    if !s.shaky.isEmpty { shakySection(s.shaky) }
                    if isEmpty(s) && focus?.isActive != true { allClear }
                }
            }
            .padding(24)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle("Today")
        .task { await load() }
    }

    private func isEmpty(_ s: TodaySession) -> Bool {
        s.due == 0 && s.nextTopic == nil && s.project == nil && s.shaky.isEmpty
    }

    private func load() async {
        async let today = store.loadToday()
        async let _ = store.refreshFocus()
        session = await today
        loading = false
        // Keep the sidebar Today badge in sync with the freshly-loaded session.
        await store.refreshCounts()
    }

    // MARK: Header

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Today").font(.largeTitle.weight(.bold))
                Text("Your session for right now.").font(.callout).foregroundStyle(.secondary)
            }
            Spacer()
            if let streak = session?.streak, streak > 0 {
                HStack(spacing: 5) {
                    Image(systemName: "flame.fill").foregroundStyle(Color.orange)
                    Text("\(streak) day\(streak == 1 ? "" : "s")")
                        .font(.callout.weight(.semibold).monospacedDigit())
                }
                .padding(.horizontal, 11).padding(.vertical, 6)
                .background(Color.orange.opacity(0.14), in: .capsule)
                .help("Consecutive days with a review")
            }
        }
    }

    // MARK: Focus

    @ViewBuilder
    private var focusSection: some View {
        if let f = focus, let plan = f.plan {
            activeFocus(f, plan)
        } else {
            setUpFocus
        }
    }

    private func activeFocus(_ f: FocusToday, _ plan: FocusPlanInfo) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text("FOCUS PLAN")
                            .font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.orange)
                        if focusPlanCount > 1 {
                            Text("· \(focusPlanCount) plans")
                                .font(.system(size: 9)).foregroundStyle(.tertiary)
                        }
                    }
                    Text(plan.name.isEmpty ? plan.roadmaps.map(\.title).joined(separator: " · ") : plan.name)
                        .font(.headline).fixedSize(horizontal: false, vertical: true)
                    Text(planSubtitle(f, plan))
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Button { onManageFocus() } label: {
                    Image(systemName: "slider.horizontal.3").foregroundStyle(.secondary)
                }
                .buttonStyle(.plain).help("Manage focus plans")
            }

            if f.periodStatus == "upcoming" || f.periodStatus == "ended" {
                Label(f.periodStatus == "upcoming" ? "Starts soon" : "Focus period ended",
                      systemImage: f.periodStatus == "upcoming" ? "clock" : "flag.checkered")
                    .font(.caption).foregroundStyle(.secondary)
            }

            ProgressView(value: f.fraction).tint(.orange)

            // Today's quota.
            HStack(spacing: 6) {
                Image(systemName: f.remaining == 0 ? "checkmark.circle.fill" : "target")
                    .foregroundStyle(f.remaining == 0 ? Color.green : Color.orange)
                Text(f.remaining == 0
                     ? "Today's \(f.target) done — nice."
                     : "Today: \(f.doneToday)/\(f.target) topics")
                    .font(.callout.weight(.medium))
                Spacer()
                if f.dueCards > 0 {
                    Button { onOpenFocusReview() } label: {
                        Label("\(f.dueCards) to review", systemImage: "rectangle.on.rectangle.angled")
                            .font(.caption.weight(.medium))
                    }
                    .buttonStyle(.plain).foregroundStyle(Color.orange)
                }
            }

            if f.todayTopics.isEmpty {
                Text("All topics in this plan are done. Edit it to add more, or end the focus.")
                    .font(.caption).foregroundStyle(.secondary)
            } else {
                VStack(spacing: 7) {
                    ForEach(f.todayTopics) { focusTopicRow($0) }
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.orange.opacity(0.06), in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.orange.opacity(0.3)))
    }

    private func planSubtitle(_ f: FocusToday, _ plan: FocusPlanInfo) -> String {
        var parts = ["\(plan.topicsPerDay) topic\(plan.topicsPerDay == 1 ? "" : "s")/day",
                     "\(f.overallDone)/\(f.overallTotal) done"]
        if let days = f.daysLeft { parts.append("\(days) day\(days == 1 ? "" : "s") left") }
        return parts.joined(separator: " · ")
    }

    private func focusTopicRow(_ t: FocusTopic) -> some View {
        Button {
            path.append(TopicRef(id: t.topicId, title: t.title))
        } label: {
            HStack(spacing: 10) {
                Image(systemName: t.status == .done ? "checkmark.circle.fill"
                      : t.hasLesson ? "book.pages.fill" : "circle")
                    .foregroundStyle(t.status == .done ? Color.green
                                     : t.hasLesson ? Color.purple : .secondary)
                VStack(alignment: .leading, spacing: 1) {
                    Text(t.title).font(.callout).lineLimit(1)
                        .strikethrough(t.status == .done)
                        .foregroundStyle(t.status == .done ? .secondary : .primary)
                    Text(t.roadmapTitle).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                if !t.ready {
                    Text("researching…").font(.caption2).foregroundStyle(.tertiary)
                }
                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
            }
            .padding(10)
            .background(.background.opacity(0.4), in: .rect(cornerRadius: 8))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    private var setUpFocus: some View {
        Button { onManageFocus() } label: {
            HStack(spacing: 12) {
                icon("scope", .orange)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Start a Focus Plan").font(.headline)
                    Text("Pick a roadmap or two and a daily pace. Get today's topics and their reviews here, plus a daily reminder.")
                        .font(.caption).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
            }
            .modifier(CardChrome(tint: .orange, filled: false))
        }
        .buttonStyle(.plain)
    }

    // MARK: Cards

    private func reviewCard(_ s: TodaySession) -> some View {
        Button(action: onOpenReview) {
            HStack(spacing: 14) {
                icon("rectangle.on.rectangle.angled", s.due > 0 ? .orange : .green)
                VStack(alignment: .leading, spacing: 3) {
                    Text(s.due > 0 ? "\(s.due) review\(s.due == 1 ? "" : "s") due" : "No reviews due")
                        .font(.headline)
                    Text(s.due > 0
                         ? "Retrieval is where memory sticks — clear these first."
                         : "You're caught up. Cards return on their own schedule.")
                        .font(.caption).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if s.due > 0 { chevron }
            }
            .modifier(CardChrome(tint: s.due > 0 ? .orange : .green, filled: s.due > 0))
        }
        .buttonStyle(.plain)
        .disabled(s.due == 0)
    }

    private func nextTopicCard(_ t: TodayTopic) -> some View {
        Button {
            path.append(TopicRef(id: t.id, title: t.title))
        } label: {
            HStack(spacing: 14) {
                icon(t.hasLesson ? "book.pages.fill" : "sparkles", .purple)
                VStack(alignment: .leading, spacing: 3) {
                    Text("LEARN NEXT")
                        .font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.purple)
                    Text(t.title).font(.headline)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(t.reason + " · " + t.roadmapTitle)
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    if !t.blurb.isEmpty {
                        Text(t.blurb).font(.caption).foregroundStyle(.secondary)
                            .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer()
                chevron
            }
            .modifier(CardChrome(tint: .purple, filled: false))
        }
        .buttonStyle(.plain)
    }

    private func projectCard(_ p: TodayProject) -> some View {
        Button { onOpenRoadmap(p.roadmapId) } label: {
            HStack(spacing: 14) {
                icon("hammer.fill", .orange)
                VStack(alignment: .leading, spacing: 3) {
                    Text("BUILD IT")
                        .font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.orange)
                    Text(p.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                    Text("\(Int(p.phaseDoneFraction * 100))% through the phase · \(p.done)/\(p.total) tasks done — time to build.")
                        .font(.caption).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                chevron
            }
            .modifier(CardChrome(tint: .orange, filled: false))
        }
        .buttonStyle(.plain)
    }

    private func shakySection(_ shaky: [TodayShaky]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Worth revisiting", systemImage: "exclamationmark.triangle.fill")
                .font(.caption.weight(.semibold)).foregroundStyle(Color.red)
            Text("You've studied these but they're not sticking yet.")
                .font(.caption).foregroundStyle(.secondary)
            ForEach(shaky) { item in
                Button {
                    path.append(TopicRef(id: item.topicId, title: item.title))
                } label: {
                    HStack(spacing: 10) {
                        MasteryBar(score: item.score, level: .shaky)
                            .frame(width: 46)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(item.title).font(.callout).lineLimit(1)
                            Text(item.roadmapTitle).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer()
                        if item.due > 0 { CountBadge(item.due) }
                        chevron
                    }
                    .padding(11)
                    .background(.quaternary.opacity(0.2), in: .rect(cornerRadius: 9))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var allClear: some View {
        ContentUnavailableView {
            Label("Nothing queued", systemImage: "checkmark.circle")
        } description: {
            Text("No reviews due and nothing flagged. Open a roadmap to keep going.")
        }
        .frame(maxWidth: .infinity).padding(.top, 20)
    }

    // MARK: Bits

    private func icon(_ name: String, _ tint: Color) -> some View {
        Image(systemName: name).font(.title2).foregroundStyle(tint).frame(width: 30)
    }
    private var chevron: some View {
        Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
    }
}

/// Shared card border/background so the Today cards read as one family.
private struct CardChrome: ViewModifier {
    let tint: Color
    let filled: Bool
    func body(content: Content) -> some View {
        content
            .padding(15)
            .frame(maxWidth: .infinity)
            .background(tint.opacity(filled ? 0.12 : 0.06), in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(tint.opacity(0.3)))
            .contentShape(.rect)
    }
}

/// A compact mastery meter — a filled bar tinted by level.
struct MasteryBar: View {
    let score: Double      // 0..1
    let level: TopicMastery.Level

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(.quaternary.opacity(0.4))
                Capsule().fill(level.tint)
                    .frame(width: max(3, geo.size.width * CGFloat(min(1, max(0, score)))))
            }
        }
        .frame(height: 5)
    }
}
