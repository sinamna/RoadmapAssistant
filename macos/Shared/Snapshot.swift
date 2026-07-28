import Foundation

/// Mirrors `GET /api/snapshot`. Shared by the app and the widget extension.
///
/// Every field must be renderable offline: the widget caches the last good
/// response and draws from it whenever the local server isn't running.
struct Snapshot: Codable, Equatable, Sendable {
    struct NextUp: Codable, Equatable, Sendable {
        var topicId: String
        var title: String
        var phase: String
        var roadmapId: String
        var roadmap: String
        /// False while this topic's resources are still being researched.
        var ready: Bool
    }

    struct RoadmapProgress: Codable, Equatable, Sendable, Identifiable {
        var id: String
        var title: String
        var done: Int
        var total: Int

        var fraction: Double { total > 0 ? Double(done) / Double(total) : 0 }
    }

    /// What the worker is doing right now. Nil when idle or paused.
    struct Activity: Codable, Equatable, Sendable {
        var kind: String          // "enrich" | "project"
        var title: String
        var phase: String
        var roadmap: String
        /// Epoch milliseconds, as JavaScript reports it.
        var startedAt: Double
        /// Latest tool call, e.g. the search query in flight.
        var step: String?

        var isProject: Bool { kind == "project" }
        var startedDate: Date { Date(timeIntervalSince1970: startedAt / 1000) }
        var elapsed: TimeInterval { Date().timeIntervalSince(startedDate) }
    }

    struct Research: Codable, Equatable, Sendable {
        var queued: Int
        var paused: Bool
        /// "budget" (hit the utilization ceiling) or "limit" (hard usage limit).
        var reason: String?
        var message: String?
        var resumesAt: Date?
        var utilization: Double?
        var ceiling: Double
        var current: Activity?

        /// True once usage is close enough to the ceiling to be worth flagging.
        var nearCeiling: Bool {
            guard let u = utilization else { return false }
            return u >= ceiling * 0.8
        }
    }

    /// How Claude requests leave the machine.
    struct Routing: Codable, Equatable, Sendable {
        var enabled: Bool
        var proxy: String?
        var kind: String?       // "socks" | "http"
        var bridged: Bool
        var problem: String?
        var summary: String

        /// Proxied *and* actually working — a configured-but-broken proxy is a
        /// warning, not a success.
        var active: Bool { enabled && problem == nil }
        var isSocks: Bool { kind == "socks" }
    }

    var generatedAt: Date
    var due: Int
    var streak: Int
    var topicsDone: Int
    var topicsTotal: Int
    var nextUp: NextUp?
    var roadmaps: [RoadmapProgress]
    var research: Research
    var routing: Routing

    var fraction: Double { topicsTotal > 0 ? Double(topicsDone) / Double(topicsTotal) : 0 }

    /// Shown before the first successful fetch, and in widget previews.
    static let placeholder = Snapshot(
        generatedAt: .now,
        due: 12,
        streak: 4,
        topicsDone: 18,
        topicsTotal: 74,
        nextUp: NextUp(
            topicId: "tp_preview",
            title: "Chunking Strategies",
            phase: "Retrieval Fundamentals",
            roadmapId: "rm_preview",
            roadmap: "AI Engineer",
            ready: true
        ),
        roadmaps: [
            RoadmapProgress(id: "a", title: "AI Engineer", done: 14, total: 40),
            RoadmapProgress(id: "b", title: "GPU Cluster Engineering", done: 4, total: 34),
        ],
        research: Research(
            queued: 6, paused: false, reason: nil, message: nil, resumesAt: nil,
            utilization: 28, ceiling: 60,
            current: Activity(
                kind: "enrich",
                title: "Hybrid Search and Reranking",
                phase: "Retrieval Fundamentals",
                roadmap: "AI Engineer",
                startedAt: Date().timeIntervalSince1970 * 1000 - 42_000,
                step: "WebSearch: reciprocal rank fusion vs cross-encoder rerank"
            )
        ),
        routing: Routing(
            enabled: true, proxy: "socks5://127.0.0.1:2080", kind: "socks",
            bridged: true, problem: nil, summary: "via socks5://127.0.0.1:2080, SOCKS bridged"
        )
    )

    static let empty = Snapshot(
        generatedAt: .distantPast,
        due: 0, streak: 0, topicsDone: 0, topicsTotal: 0,
        nextUp: nil, roadmaps: [],
        research: Research(
            queued: 0, paused: false, reason: nil, message: nil, resumesAt: nil,
            utilization: nil, ceiling: 60, current: nil
        ),
        routing: Routing(
            enabled: false, proxy: nil, kind: nil, bridged: false,
            problem: nil, summary: "direct (no proxy)"
        )
    )
}

// MARK: - Fetching

enum RoadmapAssistant {
    static let port = 3939
    static var baseURL: URL { URL(string: "http://localhost:\(port)")! }
    static var snapshotURL: URL { baseURL.appending(path: "api/snapshot") }
    static var reviewURL: URL { baseURL.appending(path: "review") }

    static func roadmapURL(_ id: String) -> URL { baseURL.appending(path: "r/\(id)") }
}

/// Result of a snapshot load, so callers can tell live data from a stale cache
/// and say so in the UI rather than silently showing old numbers as current.
struct SnapshotResult: Equatable, Sendable {
    var snapshot: Snapshot
    var isLive: Bool
    var fetchedAt: Date
}

enum SnapshotLoader {
    private static var decoder: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }

    /// Fetches from the local server. Short timeout: this runs on a widget
    /// timeline refresh where hanging is worse than failing.
    static func fetch(timeout: TimeInterval = 4) async throws -> Snapshot {
        var request = URLRequest(url: RoadmapAssistant.snapshotURL)
        request.timeoutInterval = timeout
        request.cachePolicy = .reloadIgnoringLocalCacheData

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        return try decoder.decode(Snapshot.self, from: data)
    }

    /// Fetch, falling back to the on-disk cache when the server is unreachable.
    /// Only returns nil when there is no cache and no server — i.e. genuinely
    /// nothing to show yet.
    static func load() async -> SnapshotResult? {
        if let fresh = try? await fetch() {
            SnapshotCache.write(fresh)
            return SnapshotResult(snapshot: fresh, isLive: true, fetchedAt: .now)
        }
        if let cached = SnapshotCache.read() {
            return SnapshotResult(snapshot: cached, isLive: false, fetchedAt: cached.generatedAt)
        }
        return nil
    }
}

/// Last-known-good snapshot on disk.
///
/// Written to the process's own caches directory, which both the app and the
/// (sandboxed) widget extension can always use — no App Group entitlement and
/// therefore no provisioning-profile dependency. The trade-off is that each
/// target keeps its own copy, which is fine: both refresh from the same server.
enum SnapshotCache {
    private static var url: URL? {
        guard let dir = try? FileManager.default.url(
            for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ) else { return nil }
        return dir.appending(path: "roadmap-assistant-snapshot.json")
    }

    static func write(_ snapshot: Snapshot) {
        guard let url else { return }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        try? encoder.encode(snapshot).write(to: url, options: .atomic)
    }

    static func read() -> Snapshot? {
        guard let url, let data = try? Data(contentsOf: url) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(Snapshot.self, from: data)
    }
}
