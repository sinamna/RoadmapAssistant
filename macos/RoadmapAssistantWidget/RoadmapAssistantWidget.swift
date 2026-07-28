import SwiftUI
import WidgetKit

// MARK: - Timeline

struct Entry: TimelineEntry {
    let date: Date
    let snapshot: Snapshot
    /// False when drawn from cache because the server was unreachable.
    let isLive: Bool
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry {
        Entry(date: .now, snapshot: .placeholder, isLive: true)
    }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        // Widget gallery previews must render instantly and never hit the network.
        if context.isPreview {
            completion(Entry(date: .now, snapshot: .placeholder, isLive: true))
            return
        }
        Task {
            let result = await SnapshotLoader.load()
            completion(Entry(
                date: .now,
                snapshot: result?.snapshot ?? .empty,
                isLive: result?.isLive ?? false
            ))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        Task {
            let result = await SnapshotLoader.load()
            let entry = Entry(
                date: .now,
                snapshot: result?.snapshot ?? .empty,
                isLive: result?.isLive ?? false
            )
            // Refresh sooner when we're showing stale data, so the widget
            // recovers quickly once the server comes back.
            let minutes = entry.isLive ? 15 : 5
            let next = Calendar.current.date(byAdding: .minute, value: minutes, to: .now)!
            completion(Timeline(entries: [entry], policy: .after(next)))
        }
    }
}

// MARK: - Views

/// Small: the one number worth glancing at, plus streak.
struct SmallWidgetView: View {
    let entry: Entry
    private var snap: Snapshot { entry.snapshot }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                Image(systemName: "books.vertical.fill").font(.caption2)
                Text("RoadmapAssistant").font(.caption2.weight(.semibold))
                Spacer()
                if !entry.isLive { StaleDot() }
            }
            .foregroundStyle(.secondary)

            Spacer(minLength: 4)

            Text("\(snap.due)")
                .font(.system(size: 44, weight: .semibold, design: .rounded))
                .foregroundStyle(snap.due > 0 ? Color.orange : Color.secondary)
                .contentTransition(.numericText())
            Text(snap.due == 1 ? "card due" : "cards due")
                .font(.caption).foregroundStyle(.secondary)

            Spacer(minLength: 4)

            HStack(spacing: 4) {
                Image(systemName: "flame.fill").font(.caption2)
                    .foregroundStyle(snap.streak > 0 ? Color.orange : Color.secondary)
                Text(snap.streak > 0 ? "\(snap.streak) day streak" : "no streak")
                    .font(.caption2).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                // No room for a full line here, so state that needs attention
                // gets a single glyph.
                if snap.research.paused {
                    Image(systemName: "pause.circle.fill")
                        .font(.system(size: 9))
                        .foregroundStyle(Color.red)
                        .help("Research stopped — usage ceiling reached")
                } else if snap.research.current != nil {
                    Circle().fill(Color.orange).frame(width: 4, height: 4)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .containerBackground(.fill.tertiary, for: .widget)
        .widgetURL(RoadmapAssistant.reviewURL)
    }
}

/// Medium: what to study next and how each roadmap is going.
struct MediumWidgetView: View {
    let entry: Entry
    private var snap: Snapshot { entry.snapshot }

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) {
                    Image(systemName: "books.vertical.fill").font(.caption2)
                    Text("RoadmapAssistant").font(.caption2.weight(.semibold))
                    if !entry.isLive { StaleDot() }
                }
                .foregroundStyle(.secondary)

                Spacer(minLength: 6)

                Text("\(snap.due)")
                    .font(.system(size: 38, weight: .semibold, design: .rounded))
                    .foregroundStyle(snap.due > 0 ? Color.orange : Color.secondary)
                Text(snap.due == 1 ? "card due" : "cards due")
                    .font(.caption2).foregroundStyle(.secondary)

                Spacer(minLength: 6)

                HStack(spacing: 4) {
                    Image(systemName: "flame.fill").font(.caption2)
                        .foregroundStyle(snap.streak > 0 ? Color.orange : Color.secondary)
                    Text(snap.streak > 0 ? "\(snap.streak)d" : "—")
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }
            .frame(width: 92, alignment: .leading)

            Divider()

            VStack(alignment: .leading, spacing: 7) {
                if let next = snap.nextUp {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("NEXT UP")
                            .font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)
                        Text(next.title).font(.caption.weight(.medium)).lineLimit(1)
                        Text(next.ready ? next.phase : "\(next.phase) · researching…")
                            .font(.system(size: 10))
                            .foregroundStyle(next.ready ? Color.secondary : Color.orange)
                            .lineLimit(1)
                    }
                }

                ForEach(snap.roadmaps.prefix(2)) { r in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(r.title).font(.system(size: 10)).lineLimit(1)
                            Spacer()
                            Text("\(r.done)/\(r.total)")
                                .font(.system(size: 9, design: .monospaced))
                                .foregroundStyle(.secondary)
                        }
                        ProgressView(value: r.fraction)
                            .progressViewStyle(.linear)
                            .scaleEffect(x: 1, y: 0.6, anchor: .center)
                    }
                }

                Spacer(minLength: 0)

                researchLine
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .containerBackground(.fill.tertiary, for: .widget)
        .widgetURL(RoadmapAssistant.baseURL)
    }

    /// Bottom line: what's being researched, or why it stopped. This is the
    /// state most likely to make you go and look at the app.
    @ViewBuilder
    private var researchLine: some View {
        let r = snap.research
        if let a = r.current {
            HStack(spacing: 4) {
                Circle().fill(Color.orange).frame(width: 4, height: 4)
                Text(a.isProject ? "Designing:" : "Researching:")
                    .foregroundStyle(.secondary)
                Text(a.title).lineLimit(1)
                Spacer(minLength: 0)
            }
            .font(.system(size: 9))
        } else if r.paused {
            HStack(spacing: 4) {
                Image(systemName: "pause.circle.fill").foregroundStyle(Color.red)
                Text(r.utilization.map { "Usage \(Int($0))%/\(Int(r.ceiling))% — stopped" }
                     ?? "Research stopped")
                    .foregroundStyle(Color.red)
                Spacer(minLength: 0)
            }
            .font(.system(size: 9))
        } else if r.queued > 0 {
            HStack(spacing: 4) {
                Image(systemName: "clock").foregroundStyle(.secondary)
                Text("\(r.queued) topics queued").foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
            .font(.system(size: 9))
        }
    }
}

/// Marks that the numbers came from cache rather than a live server.
struct StaleDot: View {
    var body: some View {
        Image(systemName: "wifi.slash")
            .font(.system(size: 8))
            .foregroundStyle(.secondary)
    }
}

// MARK: - Widget

/// The family has to be read from the environment inside a View — it isn't
/// available on the timeline entry.
struct EntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: Entry

    var body: some View {
        switch family {
        case .systemSmall: SmallWidgetView(entry: entry)
        default: MediumWidgetView(entry: entry)
        }
    }
}

struct RoadmapAssistantWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "RoadmapAssistantWidget", provider: Provider()) { entry in
            EntryView(entry: entry)
        }
        .configurationDisplayName("RoadmapAssistant")
        .description("Cards due for review, your streak, and what to study next.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct RoadmapAssistantWidgetBundle: WidgetBundle {
    var body: some Widget {
        RoadmapAssistantWidget()
    }
}
