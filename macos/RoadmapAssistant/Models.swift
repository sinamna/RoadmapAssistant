import Foundation
import SwiftUI

/// Models for the `/api/app/*` endpoints the native UI reads.
/// Kept separate from `Snapshot` (menu bar + widget), which is a different,
/// deliberately tiny payload.

// MARK: - Sidebar

struct RoadmapSummary: Codable, Identifiable, Hashable {
    var id: String
    var title: String
    var summary: String
    var done: Int
    var total: Int
    var due: Int

    var fraction: Double { total > 0 ? Double(done) / Double(total) : 0 }
}

// MARK: - Roadmap detail

struct Phase: Codable, Identifiable, Hashable {
    var id: String
    var idx: Int
    var title: String
    var summary: String
}

enum TopicStatus: String, Codable, CaseIterable {
    case todo, learning, done, skip

    var label: String {
        switch self {
        case .todo: "To do"
        case .learning: "Learning"
        case .done: "Done"
        case .skip: "Skipped"
        }
    }

    var tint: Color {
        switch self {
        case .todo: .secondary
        case .learning: .blue
        case .done: .green
        case .skip: .gray
        }
    }
}

/// How well a topic is actually understood, from review performance.
struct TopicMastery: Codable, Hashable {
    var cards: Int
    var reviewed: Int
    var due: Int
    var lapses: Int
    var score: Double?   // 0..1, nil when there are no cards yet

    enum Level { case none, learning, shaky, solid }

    /// A topic can be marked "done" yet be shaky in review — this reflects the
    /// truth of it. `markedDone` lets a done-but-weak topic read as shaky.
    func level(markedDone: Bool = false) -> Level {
        guard let score, reviewed > 0 else {
            return markedDone ? .shaky : .none   // done but never reviewed = shaky
        }
        if score >= 0.7 { return .solid }
        if score >= 0.4 { return .learning }
        return .shaky
    }

    var hasData: Bool { (score ?? 0) > 0 || reviewed > 0 }
}

extension TopicMastery.Level {
    var tint: Color {
        switch self {
        case .none: .secondary
        case .learning: .orange
        case .shaky: .red
        case .solid: .green
        }
    }
    var label: String {
        switch self {
        case .none: "not studied"
        case .learning: "learning"
        case .shaky: "shaky"
        case .solid: "solid"
        }
    }
    var icon: String {
        switch self {
        case .none: "circle.dotted"
        case .learning: "circle.lefthalf.filled"
        case .shaky: "exclamationmark.triangle.fill"
        case .solid: "checkmark.seal.fill"
        }
    }
}

struct Topic: Codable, Identifiable, Hashable {
    var id: String
    var phaseId: String
    var idx: Int
    var title: String
    var blurb: String
    var importance: String
    var status: TopicStatus
    var enrichStatus: String
    var resourceCount: Int
    var lessonStatus: String?
    var lessonDiagrams: Int
    var lessonWords: Int
    var mastery: TopicMastery?
    var x: Double
    var y: Double

    var isOptional: Bool { importance == "optional" }
    var hasLesson: Bool { lessonStatus == "done" }
    var lessonInProgress: Bool { lessonStatus == "pending" || lessonStatus == "running" }
    var isResearching: Bool { enrichStatus == "pending" || enrichStatus == "running" }

    var masteryLevel: TopicMastery.Level {
        (mastery ?? TopicMastery(cards: 0, reviewed: 0, due: 0, lapses: 0, score: nil))
            .level(markedDone: status == .done)
    }

    /// Distinct accent for topics that have a full lesson, so they read as the
    /// richest material in the list rather than just another row.
    var accent: Color { hasLesson ? .purple : status.tint }
}

struct GraphGeometry: Codable, Hashable {
    var width: Double
    var height: Double
    var nodeWidth: Double
    var nodeHeight: Double
}

struct GraphEdge: Codable, Hashable {
    var from: String
    var to: String
}

struct ProjectTask: Codable, Identifiable, Hashable {
    var id: String
    var idx: Int
    var text: String
    var hint: String
    var done: Bool
}

struct Project: Codable, Identifiable, Hashable {
    var id: String
    var phaseId: String
    var title: String
    var pitch: String
    var briefMd: String
    var estHours: Double?
    var stretch: String
    var status: String
    var tasks: [ProjectTask]

    var doneCount: Int { tasks.filter(\.done).count }
    var isComplete: Bool { !tasks.isEmpty && doneCount == tasks.count }
    var isPending: Bool { status == "pending" || status == "running" }
}

struct RoadmapHeader: Codable, Hashable {
    var id: String
    var title: String
    var summary: String
    var due: Int
}

struct RoadmapDetail: Codable, Hashable {
    var roadmap: RoadmapHeader
    var phases: [Phase]
    var topics: [Topic]
    var edges: [GraphEdge]
    var projects: [Project]
    var graph: GraphGeometry

    /// Topics of one phase, with lessons pinned to the top.
    ///
    /// A generated lesson is the most substantial thing in the roadmap, so it
    /// should be the first thing you see in its section rather than buried in
    /// roadmap order.
    func topics(inPhase phaseId: String) -> [Topic] {
        topics
            .filter { $0.phaseId == phaseId }
            .sorted { a, b in
                if a.hasLesson != b.hasLesson { return a.hasLesson }
                return a.idx < b.idx
            }
    }

    func project(forPhase phaseId: String) -> Project? {
        projects.first { $0.phaseId == phaseId }
    }
}

// MARK: - Topic detail

struct Resource: Codable, Identifiable, Hashable {
    var id: String
    var kind: String
    var title: String
    var url: String
    var source: String
    var durationMin: Int?
    var why: String

    var icon: String {
        switch kind {
        case "video": "play.rectangle.fill"
        case "article": "doc.text"
        case "docs": "book.closed"
        case "course": "graduationcap"
        case "paper": "doc.richtext"
        case "repo": "chevron.left.forwardslash.chevron.right"
        default: "link"
        }
    }
}

struct LessonPayload: Codable, Hashable {
    var status: String
    var contentMd: String
    var model: String
    var diagrams: Int
    var words: Int
    var error: String?
    var updatedAt: String
}

struct TopicDetail: Codable, Identifiable, Hashable {
    var id: String
    var title: String
    var blurb: String
    var importance: String
    var status: TopicStatus
    var enrichStatus: String
    var mastery: TopicMastery?
    var roadmapId: String?
    var roadmapTitle: String?
    var goal: String?
    var guideMd: String?
    var resources: [Resource]
    var lesson: LessonPayload?

    var hasLesson: Bool { lesson?.status == "done" }
    var lessonRunning: Bool {
        lesson?.status == "pending" || lesson?.status == "running"
    }
    var masteryLevel: TopicMastery.Level {
        (mastery ?? TopicMastery(cards: 0, reviewed: 0, due: 0, lapses: 0, score: nil))
            .level(markedDone: status == .done)
    }
}

// MARK: - Review

struct ReviewCard: Codable, Identifiable, Hashable {
    var id: String
    /// recall | scenario | predict | code | compare | diagnose (older: flash | quiz)
    var kind: String
    /// Optional setup shown above the question: snippet, config, log, metric.
    var context: String
    /// One line on why this matters in practice.
    var why: String
    var front: String
    var back: String
    var choices: [String]?
    var answerIdx: Int?
    /// All correct indices — present for "select all that apply" questions.
    var answerIdxs: [Int]?
    var explanation: String
    var topicTitle: String
    var roadmapTitle: String

    /// Every correct index, whether the card is single- or multi-answer.
    var correctSet: Set<Int> {
        if let a = answerIdxs, !a.isEmpty { return Set(a) }
        if let i = answerIdx { return [i] }
        return []
    }

    /// Multiple choice only when there are options AND at least one correct index.
    var isMultipleChoice: Bool {
        guard let c = choices, !c.isEmpty else { return false }
        return !correctSet.isEmpty
    }

    /// Select-all-that-apply — two or more correct options.
    var isMultiSelect: Bool { isMultipleChoice && correctSet.count > 1 }

    var label: String {
        switch kind {
        case "scenario": "SCENARIO"
        case "predict": "PREDICT"
        case "code": "CODE"
        case "compare": "COMPARE"
        case "diagnose": "DIAGNOSE"
        case "recall": "RECALL"
        case "quiz": "QUIZ"
        default: "FLASHCARD"
        }
    }

    var tint: Color {
        switch kind {
        case "scenario", "diagnose": .orange
        case "predict": .purple
        case "code": .teal
        case "compare": .blue
        default: .secondary
        }
    }

    /// Splits `context` into plain paragraphs and fenced code blocks so code can
    /// be rendered monospaced rather than as prose.
    var contextBlocks: [(isCode: Bool, text: String)] {
        guard !context.isEmpty else { return [] }
        var out: [(Bool, String)] = []
        var inCode = false
        var buffer: [String] = []

        func flush() {
            let text = buffer.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { out.append((inCode, text)) }
            buffer = []
        }

        for line in context.components(separatedBy: "\n") {
            if line.hasPrefix("```") {
                flush()
                inCode.toggle()
            } else {
                buffer.append(line)
            }
        }
        flush()
        return out.map { (isCode: $0.0, text: $0.1) }
    }
}

// MARK: - Q&A

struct QATurn: Codable, Identifiable, Hashable {
    var id: String
    var question: String
    var answer: String
    var status: String
    var error: String?

    var isDone: Bool { status == "done" }
    var isRunning: Bool { status == "pending" || status == "running" }
}

// MARK: - Settings

/// Model + effort for one kind of work.
struct TaskModel: Codable, Hashable {
    var model: String
    var effort: String
}

struct TaskMeta: Codable, Hashable {
    var label: String
    var description: String
}

/// The redacted settings the server returns (never the raw API key).
struct AppSettings: Codable {
    var apiKeySet: Bool
    var apiKeyHint: String?
    var openaiApiKeySet: Bool
    var openaiApiKeyHint: String?
    var baseUrl: String?
    var utilizationCeiling: Int
    var tasks: [String: TaskModel]
    var suggestedModels: [String]
    var taskMeta: [String: TaskMeta]

    /// Stable display order for the task rows.
    static let order = ["skeleton", "enrich", "lesson", "qa", "cards", "extend", "project"]
    static let efforts = ["low", "medium", "high", "xhigh", "max"]
}

/// A patch sent to PUT /api/app/settings. Only non-nil fields are changed.
/// `apiKey` uses `SettingsPatch.KeyChange` so we can distinguish "leave alone"
/// (omit) from "clear" (explicit null) — a plain String? can't encode null.
struct SettingsPatch: Encodable {
    var apiKey: String?? = nil
    var openaiApiKey: String?? = nil
    var baseUrl: String?? = nil
    var utilizationCeiling: Int? = nil
    var tasks: [String: TaskModel]? = nil

    enum CodingKeys: String, CodingKey {
        case apiKey, openaiApiKey, baseUrl, utilizationCeiling, tasks
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        // Double-optional: .some(.none) → encode null (clear); .some(.some) →
        // encode value; .none → omit the key entirely (leave untouched).
        if let apiKey { try c.encode(apiKey, forKey: .apiKey) }
        if let openaiApiKey { try c.encode(openaiApiKey, forKey: .openaiApiKey) }
        if let baseUrl { try c.encode(baseUrl, forKey: .baseUrl) }
        if let utilizationCeiling { try c.encode(utilizationCeiling, forKey: .utilizationCeiling) }
        if let tasks { try c.encode(tasks, forKey: .tasks) }
    }
}

// MARK: - Today

struct TodayTopic: Codable, Hashable {
    var id: String
    var title: String
    var blurb: String
    var roadmapId: String
    var roadmapTitle: String
    var phaseTitle: String
    var goal: String
    var reason: String
    var hasLesson: Bool
}

struct TodayShaky: Codable, Hashable, Identifiable {
    var topicId: String
    var title: String
    var roadmapId: String
    var roadmapTitle: String
    var score: Double
    var due: Int
    var id: String { topicId }
}

struct TodayProject: Codable, Hashable {
    var phaseId: String
    var roadmapId: String
    var roadmapTitle: String
    var title: String
    var done: Int
    var total: Int
    var phaseDoneFraction: Double
}

struct TodaySession: Codable, Hashable {
    var due: Int
    var streak: Int
    var nextTopic: TodayTopic?
    var shaky: [TodayShaky]
    var project: TodayProject?
}

// MARK: - Focus plan

struct FocusTopic: Codable, Hashable, Identifiable {
    var topicId: String
    var title: String
    var blurb: String
    var roadmapId: String
    var roadmapTitle: String
    var phaseTitle: String
    var status: TopicStatus
    var ready: Bool
    var hasLesson: Bool
    var id: String { topicId }
}

struct FocusRoadmapInfo: Codable, Hashable, Identifiable {
    var id: String
    var title: String
    var weight: Int
}

struct FocusPlanInfo: Codable, Hashable {
    var id: String
    var name: String
    var topicsPerDay: Int
    var startDate: String?
    var endDate: String?
    var roadmaps: [FocusRoadmapInfo]
}

struct FocusToday: Codable, Hashable {
    var plan: FocusPlanInfo?
    var periodStatus: String   // none | upcoming | active | ended
    var daysLeft: Int?
    var target: Int
    var doneToday: Int
    var remaining: Int
    var todayTopics: [FocusTopic]
    var completedToday: [FocusTopic]
    var dueCards: Int
    var overallDone: Int
    var overallTotal: Int

    var isActive: Bool { plan != nil }
    var fraction: Double { overallTotal > 0 ? Double(overallDone) / Double(overallTotal) : 0 }
}

/// One plan in the switcher/manager.
struct FocusPlanSummary: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var active: Bool
    var topicsPerDay: Int
    var startDate: String?
    var endDate: String?
    var roadmaps: [FocusRoadmapInfo]
    var overallDone: Int
    var overallTotal: Int

    /// A display name even when the user didn't type one.
    var displayName: String {
        name.isEmpty ? roadmaps.map(\.title).joined(separator: " · ") : name
    }
}

struct FocusResponse: Codable { var today: FocusToday; var plans: [FocusPlanSummary] }

// MARK: - Navigation

enum Route: Hashable {
    case today
    case roadmap(String)
    /// nil scopes the session to every roadmap.
    case review(String?)
    /// Review scoped to the active focus plan's roadmaps.
    case focusReview
    /// Focus-plan settings in the detail panel; nil id = create a new plan.
    case focusPlan(String?)
}

/// A lightweight topic push used from the Today screen, where only the id and
/// title are known (not the full Topic from a roadmap payload).
struct TopicRef: Hashable {
    var id: String
    var title: String
}

/// Preset, no-typing correction reasons for regenerating a lesson.
enum LessonFix: String, CaseIterable, Identifiable {
    case deeper, wrong, simpler
    var id: String { rawValue }

    var label: String {
        switch self {
        case .deeper: "Too shallow — go deeper"
        case .wrong: "Something was wrong — be accurate"
        case .simpler: "Too advanced — assume less"
        }
    }
    var icon: String {
        switch self {
        case .deeper: "arrow.down.to.line"
        case .wrong: "exclamationmark.triangle"
        case .simpler: "wand.and.stars.inverse"
        }
    }
    /// The instruction sent to the generator.
    var reason: String {
        switch self {
        case .deeper: "The previous lesson was too shallow. Go substantially deeper on the mechanism, edge cases, and the numbers that matter."
        case .wrong: "The previous lesson had inaccuracies. Be rigorous and correct; double-check claims and prefer well-established facts, citing the provided sources where possible."
        case .simpler: "The previous lesson was too advanced. Assume less prior knowledge, define terms on first use, and build up more gradually."
        }
    }
}
