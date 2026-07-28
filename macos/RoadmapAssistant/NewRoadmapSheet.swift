import SwiftUI

/// Creates a roadmap from a prose description, streaming the model's progress.
///
/// The server emits Server-Sent Events while it designs the curriculum, so the
/// sheet shows real steps rather than an indeterminate spinner for two minutes.
struct NewRoadmapSheet: View {
    /// Called with the new roadmap's id once generation succeeds.
    var onCreated: (String) async -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var description = ""
    @State private var log: [String] = []
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private let examples = [
        "Become an AI engineer who can ship RAG and agent systems in production",
        "Learn Rust well enough to contribute to a systems codebase",
        "Go from pandas to production data engineering on Spark",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("What do you want to learn?").font(.title3.weight(.semibold))
                Text("Describe the goal in your own words — where you are now and what you want to be able to do. The more specific, the better the roadmap.")
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            TextEditor(text: $description)
                .font(.body)
                .frame(height: 110)
                .padding(7)
                .background(.quaternary.opacity(0.25), in: .rect(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(.quaternary))
                .focused($focused)
                .disabled(busy)

            if !busy && log.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text("OR START FROM").font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(.secondary)
                    ForEach(examples, id: \.self) { ex in
                        Button(ex) { description = ex; focused = true }
                            .buttonStyle(.link)
                            .font(.caption)
                            .multilineTextAlignment(.leading)
                    }
                }
            }

            if !log.isEmpty {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 3) {
                            ForEach(Array(log.enumerated()), id: \.offset) { i, line in
                                Text("· \(line)")
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(i == log.count - 1 ? .primary : .secondary)
                                    .id(i)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(9)
                    }
                    .frame(height: 96)
                    .background(.quaternary.opacity(0.2), in: .rect(cornerRadius: 8))
                    .onChange(of: log.count) { _, n in
                        withAnimation { proxy.scrollTo(n - 1, anchor: .bottom) }
                    }
                }
            }

            if let error {
                Text(error).font(.caption).foregroundStyle(Color.red)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HStack {
                if busy {
                    Text("Designing the curriculum — this takes 1–2 minutes. Resources are researched afterwards in the background.")
                        .font(.caption2).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                Button("Cancel") { dismiss() }.disabled(busy)
                Button("Generate") { Task { await generate() } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(busy || description.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 520)
        .onAppear { focused = true }
    }

    private func generate() async {
        busy = true
        error = nil
        log = ["Sending to Claude…"]
        defer { busy = false }

        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: "api/generate"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["description": description])
        // Generation is slow by nature; don't let URLSession time it out.
        request.timeoutInterval = 600

        do {
            let (bytes, response) = try await URLSession.shared.bytes(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                throw URLError(.badServerResponse)
            }

            // Minimal SSE reader: "event:" then "data:" lines, frames blank-separated.
            var event = ""
            for try await line in bytes.lines {
                if line.hasPrefix("event: ") {
                    event = String(line.dropFirst(7))
                } else if line.hasPrefix("data: ") {
                    let json = String(line.dropFirst(6))
                    guard let data = json.data(using: .utf8),
                          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                    else { continue }

                    switch event {
                    case "status":
                        if let m = obj["message"] as? String { log.append(m) }
                    case "error":
                        error = obj["message"] as? String ?? "Generation failed."
                        return
                    case "done":
                        if let id = obj["id"] as? String {
                            log.append("Created — opening…")
                            await onCreated(id)
                            dismiss()
                        }
                        return
                    default:
                        break
                    }
                }
            }
        } catch {
            self.error = "Couldn't reach the server: \(error.localizedDescription)"
        }
    }
}
