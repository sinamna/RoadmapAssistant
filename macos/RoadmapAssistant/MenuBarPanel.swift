import SwiftUI

/// The menu bar popover: what's due, how the streak is doing, what to study
/// next, and one click to start.
struct MenuBarPanel: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.openWindow) private var openWindow

    private var snap: Snapshot { model.snapshot }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider()

            if model.result == nil {
                unreachable
            } else {
                stats
                if let activity = snap.research.current {
                    Divider()
                    activityRow(activity)
                }
                if let next = snap.nextUp, snap.research.current == nil { nextUpRow(next) }
                if !snap.roadmaps.isEmpty { Divider(); roadmapList }
                Divider()
                researchRow
                routingRow
            }

            Divider()
            footer
        }
        .frame(width: 300)
    }

    private var header: some View {
        HStack {
            Text("Roadmap Assistant").font(.headline)
            Spacer()
            if !model.isLive && model.result != nil {
                // Never present cached numbers as if they were current.
                Label("offline", systemImage: "wifi.slash")
                    .font(.caption2).foregroundStyle(.secondary)
                    .help("Server unreachable — showing the last known values")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private var unreachable: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Server not running").font(.callout.weight(.medium))
            Text("Nothing cached yet, so there's nothing to show.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
    }

    private var stats: some View {
        HStack(spacing: 0) {
            stat("\(snap.due)", "due", tint: snap.due > 0 ? .orange : .secondary)
            Divider().frame(height: 30)
            stat(snap.streak > 0 ? "\(snap.streak)" : "—", "day streak")
            Divider().frame(height: 30)
            stat("\(snap.topicsDone)/\(snap.topicsTotal)", "topics")
        }
        .padding(.vertical, 12)
    }

    private func stat(_ value: String, _ label: String, tint: Color = .primary) -> some View {
        VStack(spacing: 2) {
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(tint)
            Text(label).font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private func nextUpRow(_ next: Snapshot.NextUp) -> some View {
        Button {
            model.open(RoadmapAssistant.roadmapURL(next.roadmapId))
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text("NEXT UP").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                Text(next.title).font(.callout.weight(.medium)).lineLimit(1)
                HStack(spacing: 4) {
                    Text(next.phase).lineLimit(1)
                    if !next.ready {
                        Text("· researching…").foregroundStyle(.orange)
                    }
                }
                .font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14).padding(.vertical, 8)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    private var roadmapList: some View {
        VStack(spacing: 8) {
            ForEach(snap.roadmaps) { r in
                Button { model.open(RoadmapAssistant.roadmapURL(r.id)) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(r.title).font(.caption).lineLimit(1)
                            Spacer()
                            Text("\(r.done)/\(r.total)")
                                .font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                        }
                        ProgressView(value: r.fraction).controlSize(.small)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    /// The topic being researched right now, mirroring the web toast.
    private func activityRow(_ a: Snapshot.Activity) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 5) {
                PulsingDot()
                Text(a.isProject ? "DESIGNING PROJECT" : "RESEARCHING")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(Color.orange)
                Text(elapsedText(a))
                    .font(.system(size: 9).monospacedDigit())
                    .foregroundStyle(.secondary)
                Spacer()
                if snap.research.queued > 0 {
                    Text("\(snap.research.queued) queued")
                        .font(.system(size: 9)).foregroundStyle(.secondary)
                }
            }
            Text(a.title).font(.caption.weight(.medium)).lineLimit(1)
            Text("\(a.roadmap) · \(a.phase)")
                .font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1)
            if let step = a.step {
                Text(step)
                    .font(.system(size: 9, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .padding(.top, 1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    private func elapsedText(_ a: Snapshot.Activity) -> String {
        let s = max(0, Int(a.elapsed))
        return s < 60 ? "\(s)s" : "\(s / 60)m \(s % 60)s"
    }

    /// Usage against the ceiling, and why research stopped if it has.
    private var researchRow: some View {
        let r = snap.research
        let tint: Color = r.paused ? .red : (r.nearCeiling ? .orange : .secondary)

        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Image(systemName: r.paused ? "pause.circle.fill" : "chart.bar.fill")
                    .foregroundStyle(tint)
                if let u = r.utilization {
                    Text("Claude usage \(Int(u))% / \(Int(r.ceiling))%")
                        .foregroundStyle(r.paused || r.nearCeiling ? tint : .primary)
                } else {
                    Text("Claude usage unknown").foregroundStyle(.secondary)
                }
                Spacer()
                if r.queued > 0 {
                    Text("\(r.queued) queued").foregroundStyle(.secondary)
                }
            }
            if r.paused {
                Text(r.reason == "limit" ? "Usage limit hit — paused" : "Research stopped")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(Color.red)
                if let resumes = r.resumesAt {
                    Text("Resumes \(resumes.formatted(date: .omitted, time: .shortened))")
                        .font(.system(size: 10)).foregroundStyle(.secondary)
                }
            }
        }
        .font(.caption)
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    /// Proxy state — a badge when routed, a warning when not.
    private var routingRow: some View {
        let r = snap.routing
        return HStack(spacing: 6) {
            Image(systemName: r.active ? "lock.fill" : "exclamationmark.triangle.fill")
                .foregroundStyle(r.active ? Color.green : Color.orange)
            if r.active {
                Text("Proxied")
                Text(r.proxy ?? "").foregroundStyle(.secondary).lineLimit(1)
                if r.isSocks {
                    Text("· SOCKS").foregroundStyle(.secondary)
                }
            } else if let problem = r.problem {
                Text("Proxy inactive — \(problem)").foregroundStyle(Color.orange).lineLimit(2)
            } else {
                Text("Not proxied — requests go direct").foregroundStyle(Color.orange)
            }
            Spacer()
        }
        .font(.system(size: 10))
        .help(r.summary)
        .padding(.horizontal, 14).padding(.bottom, 8)
    }

    private var footer: some View {
        HStack(spacing: 8) {
            Button {
                model.open(RoadmapAssistant.reviewURL)
            } label: {
                Label("Review\(snap.due > 0 ? " (\(snap.due))" : "")", systemImage: "rectangle.on.rectangle")
            }
            .disabled(snap.due == 0)

            Button {
                openWindow(id: "main")
                NSApp.activate(ignoringOtherApps: true)
            } label: {
                Label("Open", systemImage: "macwindow")
            }

            Spacer()

            Menu {
                Button("Refresh now") { Task { await model.refresh() } }
                Button("Open in browser") { model.open(RoadmapAssistant.baseURL) }
                Divider()
                Button("Quit Roadmap Assistant") { NSApp.terminate(nil) }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .menuStyle(.borderlessButton)
            .frame(width: 22)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }
}

/// Small animated dot marking live activity, matching the web toast.
struct PulsingDot: View {
    @State private var on = false

    var body: some View {
        Circle()
            .fill(Color.orange)
            .frame(width: 5, height: 5)
            .opacity(on ? 0.35 : 1)
            .animation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: on)
            .onAppear { on = true }
    }
}
