import SwiftUI

/// The Settings window (⌘,). Lets the user bill Claude against their own API key
/// instead of the Claude Code login, tune the research budget, and pick a model
/// and effort per kind of work — a cheap model for gathering and structure, an
/// expensive one for full lessons.
struct SettingsPage: View {
    @StateObject private var store = Store()

    @State private var settings: AppSettings?
    @State private var loading = true
    @State private var saving = false
    @State private var savedAt: Date?

    // Editable drafts.
    @State private var keyDraft = ""
    @State private var clearKey = false
    @State private var openaiDraft = ""
    @State private var clearOpenai = false
    @State private var baseUrl = ""
    @State private var ceiling = 60
    @State private var tasks: [String: TaskModel] = [:]

    var body: some View {
        Form {
            if loading {
                HStack { Spacer(); ProgressView(); Spacer() }
            } else {
                accountSection
                openaiSection
                budgetSection
                modelsSection
                footer
            }
        }
        .formStyle(.grouped)
        .frame(width: 560, height: 640)
        .task { await load() }
    }

    // MARK: Account

    private var accountSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                SecureField(keyPrompt, text: $keyDraft)
                    .textFieldStyle(.roundedBorder)
                    .disabled(clearKey)
                    .onChange(of: keyDraft) { _, v in if !v.isEmpty { clearKey = false } }

                HStack(spacing: 10) {
                    if settings?.apiKeySet == true {
                        Toggle("Remove key (use Claude Code login)", isOn: $clearKey)
                            .toggleStyle(.checkbox)
                            .font(.caption)
                    }
                    Spacer()
                }
            }

            TextField("API base URL (optional)", text: $baseUrl)
                .textFieldStyle(.roundedBorder)
        } header: {
            Text("Anthropic account")
        } footer: {
            Text(settings?.apiKeySet == true
                 ? "A key is set — Claude calls bill against it. Leave the field blank to keep it; check the box to remove it and fall back to your Claude Code login."
                 : "Leave blank to use your Claude Code login (the default). Enter a key to bill against the Anthropic API instead. The key is stored locally and never shown again once saved.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private var keyPrompt: String {
        if clearKey { return "Will be removed on save" }
        if let hint = settings?.apiKeyHint { return "Key set (\(hint)) — enter a new key to replace" }
        return "sk-ant-…"
    }

    // MARK: OpenAI

    private var openaiSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                SecureField(openaiPrompt, text: $openaiDraft)
                    .textFieldStyle(.roundedBorder)
                    .disabled(clearOpenai)
                    .onChange(of: openaiDraft) { _, v in if !v.isEmpty { clearOpenai = false } }
                if settings?.openaiApiKeySet == true {
                    Toggle("Remove OpenAI key", isOn: $clearOpenai)
                        .toggleStyle(.checkbox).font(.caption)
                }
            }
        } header: {
            Text("OpenAI (optional)")
        } footer: {
            Text("Set this to use OpenAI for any task below whose model is an OpenAI model (e.g. gpt-5, o3). The provider is chosen automatically from the model id.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private var openaiPrompt: String {
        if clearOpenai { return "Will be removed on save" }
        if let hint = settings?.openaiApiKeyHint { return "Key set (\(hint))" }
        return "sk-…"
    }

    // MARK: Budget

    private var budgetSection: some View {
        Section {
            HStack {
                Text("Pause research at")
                Spacer()
                Text("\(ceiling)%")
                    .font(.body.monospacedDigit().weight(.medium))
                    .foregroundStyle(.secondary)
            }
            Slider(value: Binding(
                get: { Double(ceiling) },
                set: { ceiling = Int($0.rounded()) }
            ), in: 10...100, step: 5)
        } header: {
            Text("Research budget")
        } footer: {
            Text("Background resource-gathering stops once plan usage reaches this threshold, leaving the rest of your session for interactive use. Lessons and questions you ask directly always run regardless.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    // MARK: Models

    private var modelsSection: some View {
        Section {
            ForEach(AppSettings.order, id: \.self) { key in
                if let meta = settings?.taskMeta[key] {
                    taskRow(key: key, meta: meta)
                    if key != AppSettings.order.last { Divider() }
                }
            }
        } header: {
            Text("Models")
        } footer: {
            Text("Pick a model and effort for each kind of work. Cheaper models (Sonnet, Haiku) are fine for gathering and structure; a lesson benefits from the most capable model. Model IDs are free-text so you can use any model your key or login can reach.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private func taskRow(key: String, meta: TaskMeta) -> some View {
        let binding = Binding<TaskModel>(
            get: { tasks[key] ?? TaskModel(model: "", effort: "high") },
            set: { tasks[key] = $0 }
        )
        return VStack(alignment: .leading, spacing: 6) {
            Text(meta.label).font(.callout.weight(.medium))
            Text(meta.description).font(.caption).foregroundStyle(.secondary)

            HStack(spacing: 8) {
                TextField("model id", text: binding.model)
                    .textFieldStyle(.roundedBorder)

                if let suggestions = settings?.suggestedModels, !suggestions.isEmpty {
                    Menu {
                        ForEach(suggestions, id: \.self) { m in
                            Button(m) { tasks[key]?.model = m }
                        }
                    } label: {
                        Image(systemName: "chevron.down")
                    }
                    .menuStyle(.borderlessButton)
                    .frame(width: 28)
                    .help("Suggested models")
                }

                Picker("", selection: binding.effort) {
                    ForEach(AppSettings.efforts, id: \.self) { e in
                        Text(e.capitalized).tag(e)
                    }
                }
                .labelsHidden()
                .frame(width: 110)
            }
        }
        .padding(.vertical, 2)
    }

    // MARK: Footer

    private var footer: some View {
        Section {
            HStack {
                if let savedAt {
                    Label("Saved", systemImage: "checkmark.circle.fill")
                        .font(.caption).foregroundStyle(Color.green)
                        .id(savedAt) // re-animate on each save
                        .transition(.opacity)
                }
                Spacer()
                Button("Reset to defaults") { Task { await resetDefaults() } }
                    .disabled(saving)
                Button("Save") { Task { await save() } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(saving)
            }
        }
    }

    // MARK: Data

    private func load() async {
        loading = true
        if let s = await store.loadSettings() {
            apply(s)
        }
        loading = false
    }

    private func apply(_ s: AppSettings) {
        settings = s
        baseUrl = s.baseUrl ?? ""
        ceiling = s.utilizationCeiling
        tasks = s.tasks
        keyDraft = ""
        clearKey = false
        openaiDraft = ""
        clearOpenai = false
    }

    private func save() async {
        saving = true
        var patch = SettingsPatch()
        if clearKey {
            patch.apiKey = .some(nil) // explicit null → clear
        } else if !keyDraft.trimmingCharacters(in: .whitespaces).isEmpty {
            patch.apiKey = .some(keyDraft.trimmingCharacters(in: .whitespaces))
        } // else omit → leave the stored key untouched
        if clearOpenai {
            patch.openaiApiKey = .some(nil)
        } else if !openaiDraft.trimmingCharacters(in: .whitespaces).isEmpty {
            patch.openaiApiKey = .some(openaiDraft.trimmingCharacters(in: .whitespaces))
        }
        patch.baseUrl = .some(baseUrl.trimmingCharacters(in: .whitespaces).isEmpty
                              ? nil : baseUrl.trimmingCharacters(in: .whitespaces))
        patch.utilizationCeiling = ceiling
        patch.tasks = tasks

        if let updated = await store.saveSettings(patch) {
            apply(updated)
            withAnimation { savedAt = Date() }
        }
        saving = false
    }

    private func resetDefaults() async {
        // Clears the key and restores the seeded model/threshold defaults.
        saving = true
        var patch = SettingsPatch()
        patch.apiKey = .some(nil)
        patch.baseUrl = .some(nil)
        patch.utilizationCeiling = 60
        patch.tasks = [
            "skeleton": .init(model: "claude-sonnet-5", effort: "high"),
            "enrich": .init(model: "claude-sonnet-5", effort: "high"),
            "lesson": .init(model: "claude-opus-4-8", effort: "high"),
            "qa": .init(model: "claude-sonnet-5", effort: "high"),
            "cards": .init(model: "claude-sonnet-5", effort: "high"),
            "extend": .init(model: "claude-sonnet-5", effort: "high"),
            "project": .init(model: "claude-sonnet-5", effort: "high"),
        ]
        if let updated = await store.saveSettings(patch) {
            apply(updated)
            withAnimation { savedAt = Date() }
        }
        saving = false
    }
}
