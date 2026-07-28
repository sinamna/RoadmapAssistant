import Foundation
import SwiftUI

/// Talks to the local server for the native UI.
///
/// Everything is a plain fetch against `localhost:3939` — the server owns all
/// state, so the app holds no database and never has to reconcile anything.
@MainActor
final class Store: ObservableObject {
    @Published var roadmaps: [RoadmapSummary] = []
    @Published var detail: RoadmapDetail?
    @Published var loadingDetail = false
    @Published var lastError: String?

    /// Focus plans + today's focus session, shared by the sidebar and Today.
    @Published var focus: FocusResponse?

    /// Last review fetch's outcome (HTTP status, raw vs decoded counts, any decode
    /// error), surfaced in the review UI to explain an unexpectedly empty session.
    @Published var lastReviewDiagnostic: String?

    /// Topic ids whose lesson this app kicked off, so the UI can show progress
    /// immediately rather than waiting for the next poll to confirm.
    @Published var pendingLessons: Set<String> = []

    private var detailTimer: Timer?

    private static var decoder: JSONDecoder { JSONDecoder() }

    private func get<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: path))
        request.timeoutInterval = 10
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        return try Self.decoder.decode(T.self, from: data)
    }

    // MARK: Sidebar

    struct RoadmapsResponse: Codable { var roadmaps: [RoadmapSummary] }

    func loadRoadmaps() async {
        do {
            roadmaps = try await get("api/app/roadmaps", as: RoadmapsResponse.self).roadmaps
            lastError = nil
        } catch {
            lastError = "Can't reach Roadmap Assistant on port \(RoadmapAssistant.port)."
        }
    }

    /// Re-fetch the roadmap summaries (which carry the per-roadmap due counts) so
    /// the sidebar badges and the Today counter reflect reality after you review
    /// cards — otherwise they stay stuck at the count loaded when the app opened.
    func refreshCounts() async {
        await loadRoadmaps()
    }

    // MARK: Roadmap detail

    func loadDetail(_ id: String, showSpinner: Bool = true) async {
        if showSpinner { loadingDetail = true }
        defer { loadingDetail = false }
        do {
            detail = try await get("api/app/roadmap/\(id)", as: RoadmapDetail.self)
            lastError = nil
        } catch {
            lastError = "Couldn't load that roadmap."
        }
    }

    /// Polls while anything is still being generated, so lessons, research and
    /// projects fill in without the user refreshing.
    func watchDetail(_ id: String) {
        detailTimer?.invalidate()
        detailTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                let busy = self.detail?.topics.contains { $0.isResearching || $0.lessonInProgress } ?? false
                let projectsBusy = self.detail?.projects.contains(where: \.isPending) ?? false
                guard busy || projectsBusy || !self.pendingLessons.isEmpty else { return }
                await self.loadDetail(id, showSpinner: false)
                // Drop ids the server now reports as finished.
                self.pendingLessons = self.pendingLessons.filter { tid in
                    self.detail?.topics.first { $0.id == tid }?.lessonInProgress ?? false
                }
            }
        }
    }

    func stopWatching() {
        detailTimer?.invalidate()
        detailTimer = nil
    }

    // MARK: Topic

    func loadTopic(_ id: String) async -> TopicDetail? {
        try? await get("api/app/topic/\(id)", as: TopicDetail.self)
    }

    func setStatus(topicId: String, status: TopicStatus) async {
        // Optimistic: the list should respond to the click immediately.
        if let i = detail?.topics.firstIndex(where: { $0.id == topicId }) {
            detail?.topics[i].status = status
        }
        await post("api/progress", body: ["topicId": topicId, "status": status.rawValue])
    }

    func toggleProjectTask(_ taskId: String, done: Bool) async {
        if var d = detail {
            for pi in d.projects.indices {
                if let ti = d.projects[pi].tasks.firstIndex(where: { $0.id == taskId }) {
                    d.projects[pi].tasks[ti].done = done
                }
            }
            detail = d
        }
        await post("api/projects", body: ["taskId": taskId, "done": done])
    }

    /// Kicks off the expensive Opus lesson for a topic. `feedback` is an optional
    /// preset correction reason for a rewrite (e.g. "too shallow — go deeper").
    func generateLesson(topicId: String, feedback: String? = nil) async {
        pendingLessons.insert(topicId)
        if let i = detail?.topics.firstIndex(where: { $0.id == topicId }) {
            detail?.topics[i].lessonStatus = "pending"
        }
        await post("api/app/topic/\(topicId)/lesson", body: feedback.map { ["feedback": $0] } ?? [:])
    }

    // MARK: Today

    func loadToday() async -> TodaySession? {
        try? await get("api/app/today", as: TodaySession.self)
    }

    // MARK: Focus plan

    @discardableResult
    func refreshFocus() async -> FocusResponse? {
        let r = try? await get("api/app/focus", as: FocusResponse.self)
        if let r { focus = r }
        return r
    }

    /// Create (nil id) or update a plan. `roadmaps` is [(id, weight)]. Dates are
    /// "YYYY-MM-DD" or nil. A new plan becomes active.
    func upsertFocus(
        id: String?,
        name: String,
        roadmaps: [(String, Int)],
        topicsPerDay: Int,
        startDate: String?,
        endDate: String?
    ) async -> FocusResponse? {
        var body: [String: Any] = [
            "name": name,
            "roadmaps": roadmaps.map { ["id": $0.0, "weight": $0.1] },
            "topicsPerDay": topicsPerDay,
        ]
        if let id { body["id"] = id }
        if let startDate { body["startDate"] = startDate }
        if let endDate { body["endDate"] = endDate }
        return await focusRequest("api/app/focus", method: "PUT", body: body)
    }

    func selectFocus(id: String) async -> FocusResponse? {
        await focusRequest("api/app/focus/select", method: "POST", body: ["id": id])
    }

    func deleteFocus(id: String) async -> FocusResponse? {
        await focusRequest("api/app/focus?id=\(id)", method: "DELETE", body: nil)
    }

    private func focusRequest(_ path: String, method: String, body: [String: Any]?) async -> FocusResponse? {
        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: path))
        request.httpMethod = method
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        request.timeoutInterval = 10
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, http.statusCode == 200 else { return nil }
        let r = try? Self.decoder.decode(FocusResponse.self, from: data)
        if let r { focus = r }
        return r
    }

    // MARK: Review

    /// Decodes leniently: a single card that fails to decode is skipped rather
    /// than blanking the whole session (Swift decodes arrays all-or-nothing).
    struct ReviewResponse: Codable {
        var cards: [ReviewCard]
        private struct Skip: Decodable {}
        enum CodingKeys: String, CodingKey { case cards }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            var arr = try c.nestedUnkeyedContainer(forKey: .cards)
            var out: [ReviewCard] = []
            while !arr.isAtEnd {
                if let card = try? arr.decode(ReviewCard.self) {
                    out.append(card)
                } else {
                    _ = try? arr.decode(Skip.self) // consume the bad element and move on
                }
            }
            cards = out
        }
    }

    func loadReview(roadmapId: String?, focus: Bool = false, practice: Bool = false) async -> [ReviewCard] {
        // Build the query with real URLQueryItems. Passing "…?roadmap=x" to
        // URL.appending(path:) percent-encodes the "?" into the path, producing a
        // 404 — which is what made scoped/focus review sessions come up empty.
        var items: [URLQueryItem] = []
        if focus { items.append(URLQueryItem(name: "focus", value: "1")) }
        else if let roadmapId { items.append(URLQueryItem(name: "roadmap", value: roadmapId)) }
        if practice { items.append(URLQueryItem(name: "practice", value: "1")) }

        var comps = URLComponents(
            url: RoadmapAssistant.baseURL.appending(path: "api/app/review"),
            resolvingAgainstBaseURL: false
        )!
        comps.queryItems = items.isEmpty ? nil : items
        let path = comps.url!.absoluteString  // for the diagnostic text

        var request = URLRequest(url: comps.url!)
        request.timeoutInterval = 10
        request.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? -1
            guard code == 200 else {
                lastReviewDiagnostic = "HTTP \(code) · \(path)"
                return []
            }
            // Raw count straight from JSON, independent of Codable.
            let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            let rawArray = obj?["cards"] as? [[String: Any]]
            let rawCount = rawArray?.count ?? -1
            let decoded = (try? Self.decoder.decode(ReviewResponse.self, from: data))?.cards ?? []

            if rawCount > 0, decoded.count < rawCount {
                // Some cards were dropped — surface the first real decode error.
                var reason = "unknown decode error"
                if let rawArray {
                    for (i, cardObj) in rawArray.enumerated() {
                        guard let cardData = try? JSONSerialization.data(withJSONObject: cardObj) else { continue }
                        do { _ = try Self.decoder.decode(ReviewCard.self, from: cardData) }
                        catch { reason = "card \(i): \(error)"; break }
                    }
                }
                lastReviewDiagnostic = "raw \(rawCount), decoded \(decoded.count) — \(reason)"
            } else {
                lastReviewDiagnostic = "HTTP 200 · raw \(rawCount) · decoded \(decoded.count)"
            }
            return decoded
        } catch {
            lastReviewDiagnostic = "request failed: \(error.localizedDescription)"
            return []
        }
    }

    /// Rewrites a roadmap's review questions with the richer formats.
    func regenerateCards(roadmapId: String) async {
        await post("api/app/roadmap/\(roadmapId)/cards", body: [:])
    }

    /// Regenerate review cards for a scope: one roadmap, the focus plan, or all.
    func regenerateReviews(roadmapId: String?, focus: Bool) async {
        await manageCards(action: "regenerate", roadmapId: roadmapId, focus: focus)
    }

    /// Delete review cards for a scope (and their review history).
    func deleteReviews(roadmapId: String?, focus: Bool) async {
        await manageCards(action: "delete", roadmapId: roadmapId, focus: focus)
    }

    private func manageCards(action: String, roadmapId: String?, focus: Bool) async {
        let scope = focus ? "focus" : (roadmapId != nil ? "roadmap" : "all")
        var body: [String: Any] = ["action": action, "scope": scope]
        if let roadmapId { body["roadmapId"] = roadmapId }
        await post("api/app/cards", body: body)
    }

    /// Re-queues research for every topic in a roadmap (fresh resources + cards).
    func reResearchRoadmap(roadmapId: String) async {
        await post("api/app/roadmap/\(roadmapId)/reresearch", body: [:])
    }

    /// Re-research one topic in the background: fresh resources, guide, and cards.
    func reResearchTopic(topicId: String) async {
        await post("api/app/topic/\(topicId)/enrich", body: [:])
    }

    /// Regenerate just this topic's review cards.
    func regenerateTopicCards(topicId: String) async {
        await post("api/app/topic/\(topicId)/cards", body: [:])
    }

    // MARK: Q&A

    struct QAResponse: Codable { var thread: [QATurn] }

    func loadQA(topicId: String) async -> [QATurn] {
        (try? await get("api/app/topic/\(topicId)/qa", as: QAResponse.self))?.thread ?? []
    }

    struct AskResponse: Codable { var id: String }

    func ask(topicId: String, question: String) async -> String? {
        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: "api/app/topic/\(topicId)/qa"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["question": question])
        request.timeoutInterval = 10
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let r = try? JSONDecoder().decode(AskResponse.self, from: data) else { return nil }
        return r.id
    }

    func grade(cardId: String, grade: Int) async {
        await post("api/review", body: ["cardId": cardId, "grade": grade])
    }

    /// Saves a completed Q&A exchange as a review card (due now). Returns true if
    /// a new card was created (false if an identical one already existed).
    func saveQACard(qaId: String) async -> Bool {
        struct R: Codable { var saved: Bool }
        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: "api/app/qa/\(qaId)/card"))
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let r = try? JSONDecoder().decode(R.self, from: data) else { return false }
        return r.saved
    }

    // MARK: Export

    /// Downloads an export and returns (suggestedFilename, data).
    func exportRoadmap(roadmapId: String, format: String) async -> (String, Data)? {
        let url = RoadmapAssistant.baseURL.appending(path: "api/app/roadmap/\(roadmapId)/export")
            .appending(queryItems: [URLQueryItem(name: "format", value: format)])
        guard let (data, response) = try? await URLSession.shared.data(from: url),
              let http = response as? HTTPURLResponse, http.statusCode == 200 else { return nil }

        // Prefer the server's Content-Disposition filename.
        var name = "roadmap"
        if let cd = http.value(forHTTPHeaderField: "Content-Disposition"),
           let range = cd.range(of: #"filename="([^"]+)""#, options: .regularExpression) {
            name = String(cd[range]).replacingOccurrences(of: "filename=\"", with: "")
                .replacingOccurrences(of: "\"", with: "")
        }
        return (name, data)
    }

    // MARK: Settings

    func loadSettings() async -> AppSettings? {
        try? await get("api/app/settings", as: AppSettings.self)
    }

    /// Sends a patch (only the keys present are changed) and returns the fresh,
    /// redacted settings from the server.
    func saveSettings(_ patch: SettingsPatch) async -> AppSettings? {
        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: "api/app/settings"))
        request.httpMethod = "PUT"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(patch)
        request.timeoutInterval = 10
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, http.statusCode == 200 else { return nil }
        return try? Self.decoder.decode(AppSettings.self, from: data)
    }

    // MARK: Helpers

    private func post(_ path: String, body: [String: Any]) async {
        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        request.timeoutInterval = 10
        _ = try? await URLSession.shared.data(for: request)
    }
}
