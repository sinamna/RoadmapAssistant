import SwiftUI

/// The roadmap graph, drawn natively at full height inside a ScrollView.
///
/// Node positions come from the server (dagre), so this view only has to place
/// and draw. Crucially the canvas is sized to the *whole* graph rather than the
/// viewport, so the page genuinely extends to the bottom and scrolls — you can
/// read a 40-topic roadmap at full size instead of zooming out until the labels
/// vanish.
struct RoadmapGraph: View {
    let detail: RoadmapDetail
    var onOpen: (Topic) -> Void

    @State private var scale: CGFloat = 1
    @State private var didCenter = false

    private var geo: GraphGeometry { detail.graph }
    private var positions: [String: CGPoint] {
        Dictionary(uniqueKeysWithValues: detail.topics.map { ($0.id, CGPoint(x: $0.x, y: $0.y)) })
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView([.vertical, .horizontal]) {
                let canvasWidth = max(geo.width, 320) + 80
                let canvasHeight = geo.height + 80

                ZStack(alignment: .topLeading) {
                    edges
                    nodes
                }
                .frame(width: canvasWidth, height: canvasHeight, alignment: .topLeading)
                .padding(40)
                // scaleEffect is purely visual — it does not change the layout size
                // SwiftUI reports to the ScrollView. So scale from .topLeading and
                // then restate the frame at the scaled size on *both* axes; scaling
                // only the height (or anchoring at .top) leaves the scroll content
                // size wrong and scrolling dies as soon as you zoom out.
                .scaleEffect(scale, anchor: .topLeading)
                .frame(
                    width: (canvasWidth + 80) * scale,
                    height: (canvasHeight + 80) * scale,
                    alignment: .topLeading
                )
            }
            // A wide dagre layout can place the first topics far from the top-left
            // corner, so the graph opens on blank canvas. Scroll to the first
            // topic once so the roadmap's start is in view.
            .onAppear { centerOnStart(proxy) }
            .onChange(of: detail.roadmap.id) { _, _ in didCenter = false; centerOnStart(proxy) }
        }
        .background(.background)
        .toolbar {
            ToolbarItemGroup(placement: .automatic) {
                Button { zoom(-0.15) } label: { Image(systemName: "minus.magnifyingglass") }
                    .disabled(scale <= 0.5)
                Text("\(Int(scale * 100))%")
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    .frame(width: 40)
                Button { zoom(0.15) } label: { Image(systemName: "plus.magnifyingglass") }
                    .disabled(scale >= 1.6)
                Button("Reset") { withAnimation(.easeOut(duration: 0.15)) { scale = 1 } }
                    .disabled(scale == 1)
            }
        }
    }

    private func zoom(_ delta: CGFloat) {
        withAnimation(.easeOut(duration: 0.15)) {
            scale = min(1.6, max(0.5, scale + delta))
        }
    }

    /// Bring the first topic (the roadmap's entry point) into view, once.
    private func centerOnStart(_ proxy: ScrollViewProxy) {
        guard !didCenter, let first = detail.topics.first else { return }
        didCenter = true
        // Let the content lay out before scrolling to it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
            withAnimation(.easeOut(duration: 0.2)) {
                proxy.scrollTo(first.id, anchor: UnitPoint(x: 0.5, y: 0.15))
            }
        }
    }

    // MARK: Drawing

    private var edges: some View {
        Canvas { context, _ in
            for edge in detail.edges {
                guard let a = positions[edge.from], let b = positions[edge.to] else { continue }
                let start = CGPoint(x: a.x + geo.nodeWidth / 2, y: a.y + geo.nodeHeight)
                let end = CGPoint(x: b.x + geo.nodeWidth / 2, y: b.y)

                // Vertical-tangent curve, so links read as flowing downward
                // through the phases rather than cutting across.
                var path = Path()
                path.move(to: start)
                let midY = (start.y + end.y) / 2
                path.addCurve(
                    to: end,
                    control1: CGPoint(x: start.x, y: midY),
                    control2: CGPoint(x: end.x, y: midY)
                )

                let optional = detail.topics.first { $0.id == edge.to }?.isOptional ?? false
                context.stroke(
                    path,
                    with: .color(.secondary.opacity(0.35)),
                    style: StrokeStyle(
                        lineWidth: 1.4,
                        lineCap: .round,
                        dash: optional ? [5, 4] : []
                    )
                )
            }
        }
        .frame(width: geo.width + 80, height: geo.height + 80)
        .allowsHitTesting(false)
    }

    private var nodes: some View {
        ForEach(detail.topics) { topic in
            GraphNode(topic: topic, size: CGSize(width: geo.nodeWidth, height: geo.nodeHeight))
                .position(
                    x: topic.x + geo.nodeWidth / 2,
                    y: topic.y + geo.nodeHeight / 2
                )
                .id(topic.id)
                .onTapGesture { onOpen(topic) }
        }
    }
}

private struct GraphNode: View {
    let topic: Topic
    let size: CGSize

    var body: some View {
        HStack(spacing: 7) {
            Circle()
                .fill(topic.accent)
                .frame(width: 7, height: 7)

            VStack(alignment: .leading, spacing: 1) {
                Text(topic.title)
                    .font(.system(size: 11, weight: topic.hasLesson ? .semibold : .medium))
                    .lineLimit(1)
                    .strikethrough(topic.status == .skip)
                Text(subtitle)
                    .font(.system(size: 8))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 9)
        .frame(width: size.width, height: size.height)
        .background(.quaternary.opacity(0.3), in: .rect(cornerRadius: 8))
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .strokeBorder(
                    topic.hasLesson ? Color.purple.opacity(0.65) : topic.accent.opacity(0.4),
                    style: StrokeStyle(lineWidth: 1, dash: topic.isOptional ? [4, 3] : [])
                )
        )
        .contentShape(.rect)
        .help(topic.blurb)
    }

    private var subtitle: String {
        if topic.hasLesson { return "lesson · \(topic.lessonDiagrams) diagrams" }
        if topic.lessonInProgress { return "writing lesson…" }
        if topic.isResearching { return "researching…" }
        return "\(topic.resourceCount) resources"
    }
}
