import SwiftUI

/// Focus-plan settings, shown in the detail panel (not a sheet). Clicking a
/// plan's title in the sidebar opens this; the tick in the sidebar is what
/// actually switches which plan is active. `planId == nil` creates a new plan.
struct FocusPlanDetail: View {
    @ObservedObject var store: Store
    let planId: String?
    var onDone: () -> Void

    @State private var name = ""
    @State private var weights: [String: Int] = [:]   // roadmapId → weight (present = selected)
    @State private var perDay = 2
    @State private var hasPeriod = false
    @State private var start = Date()
    @State private var end = Calendar.current.date(byAdding: .day, value: 30, to: Date())!
    @State private var loaded = false
    @State private var saving = false

    private var editing: FocusPlanSummary? {
        planId.flatMap { id in store.focus?.plans.first { $0.id == id } }
    }

    var body: some View {
        Form {
            Section("Name") {
                TextField("e.g. AI eng sprint (optional)", text: $name)
            }

            Section {
                if store.roadmaps.isEmpty {
                    Text("No roadmaps yet.").foregroundStyle(.secondary)
                }
                ForEach(store.roadmaps) { r in roadmapRow(r) }
            } header: {
                Text("Roadmaps & weight")
            } footer: {
                Text("Weight splits the daily topics across roadmaps — a roadmap with weight 2 gets twice as many as one with weight 1.")
            }

            Section("Pace") {
                Stepper(value: $perDay, in: 1...10) {
                    HStack { Text("Topics per day"); Spacer()
                        Text("\(perDay)").monospacedDigit().foregroundStyle(.secondary) }
                }
                Toggle("Set a focus period", isOn: $hasPeriod)
                if hasPeriod {
                    DatePicker("Start", selection: $start, displayedComponents: .date)
                    DatePicker("End", selection: $end, in: start..., displayedComponents: .date)
                }
            }
        }
        .formStyle(.grouped)
        .navigationTitle(editing == nil ? "New Focus Plan" : (editing!.displayName))
        .toolbar {
            if editing != nil {
                ToolbarItem(placement: .destructiveAction) {
                    Button("Delete", role: .destructive) {
                        saving = true
                        Task { await store.deleteFocus(id: editing!.id); onDone() }
                    }
                    .disabled(saving)
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(editing == nil ? "Create" : "Save") { save() }
                    .disabled(weights.isEmpty || saving)
            }
        }
        .task(id: planId) { populate() }
    }

    private func populate() {
        // Fill the form once from the plan being edited (or defaults for a new one).
        guard !loaded else { return }
        if let e = editing {
            name = e.name
            weights = Dictionary(uniqueKeysWithValues: e.roadmaps.map { ($0.id, $0.weight) })
            perDay = e.topicsPerDay
            hasPeriod = e.startDate != nil || e.endDate != nil
            if let s = Self.parse(e.startDate) { start = s }
            if let en = Self.parse(e.endDate) { end = en }
        }
        loaded = true
    }

    private func roadmapRow(_ r: RoadmapSummary) -> some View {
        let selected = weights[r.id] != nil
        return HStack(spacing: 10) {
            Button {
                if selected { weights[r.id] = nil } else { weights[r.id] = 1 }
            } label: {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? Color.orange : .secondary)
            }
            .buttonStyle(.plain)

            Text(r.title).lineLimit(1)
            Spacer()
            if selected {
                Stepper(value: Binding(
                    get: { weights[r.id] ?? 1 },
                    set: { weights[r.id] = $0 }
                ), in: 1...5) {
                    Text("×\(weights[r.id] ?? 1)").monospacedDigit().foregroundStyle(.secondary)
                }
                .fixedSize()
            }
        }
    }

    private func save() {
        saving = true
        // Preserve the roadmap-list order (that's the reading order).
        let ordered: [(String, Int)] = store.roadmaps
            .filter { weights[$0.id] != nil }
            .map { ($0.id, weights[$0.id] ?? 1) }
        Task {
            await store.upsertFocus(
                id: editing?.id,
                name: name.trimmingCharacters(in: .whitespaces),
                roadmaps: ordered,
                topicsPerDay: perDay,
                startDate: hasPeriod ? Self.format(start) : nil,
                endDate: hasPeriod ? Self.format(end) : nil
            )
            onDone()
        }
    }

    // "YYYY-MM-DD" in UTC, matching how the server compares dates.
    private static let fmt: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
    static func format(_ d: Date) -> String { fmt.string(from: d) }
    static func parse(_ s: String?) -> Date? { s.flatMap { fmt.date(from: $0) } }
}
