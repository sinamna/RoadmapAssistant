import SwiftUI

/// Extends an existing roadmap with new phases, without re-evaluating what's
/// already there. Streams the model's progress, same as new-roadmap generation.
struct ExtendSheet: View {
    let roadmapId: String
    let roadmapTitle: String
    var onExtended: () async -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var goal = ""
    @State private var log: [String] = []
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Extend “\(roadmapTitle)”").font(.title3.weight(.semibold))
                Text("Add new phases in a direction you choose. Everything already in the roadmap stays exactly as it is — nothing is re-generated.")
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            TextEditor(text: $goal)
                .font(.body)
                .frame(height: 90)
                .padding(7)
                .background(.quaternary.opacity(0.25), in: .rect(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(.quaternary))
                .focused($focused)
                .disabled(busy)
                .overlay(alignment: .topLeading) {
                    if goal.isEmpty {
                        Text("e.g. go deeper on evaluation and offline testing")
                            .font(.body).foregroundStyle(.tertiary)
                            .padding(.horizontal, 12).padding(.vertical, 15)
                            .allowsHitTesting(false)
                    }
                }

            if !log.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(log.enumerated()), id: \.offset) { i, line in
                        Text("· \(line)")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(i == log.count - 1 ? .primary : .secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(9)
                .background(.quaternary.opacity(0.2), in: .rect(cornerRadius: 8))
            }

            if let error {
                Text(error).font(.caption).foregroundStyle(Color.red)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.disabled(busy)
                Button(busy ? "Extending…" : "Extend") { Task { await extend() } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(busy || goal.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 500)
        .onAppear { focused = true }
    }

    private func extend() async {
        busy = true; error = nil; log = ["Sending to Claude…"]
        defer { busy = false }

        var request = URLRequest(url: RoadmapAssistant.baseURL.appending(path: "api/app/roadmap/\(roadmapId)/extend"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["goal": goal])
        request.timeoutInterval = 300

        do {
            let (bytes, response) = try await URLSession.shared.bytes(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                throw URLError(.badServerResponse)
            }
            var event = ""
            for try await line in bytes.lines {
                if line.hasPrefix("event: ") {
                    event = String(line.dropFirst(7))
                } else if line.hasPrefix("data: ") {
                    guard let data = String(line.dropFirst(6)).data(using: .utf8),
                          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                    else { continue }
                    switch event {
                    case "status": if let m = obj["message"] as? String { log.append(m) }
                    case "error": error = obj["message"] as? String ?? "Failed."; return
                    case "done":
                        let added = obj["added"] as? Int ?? 0
                        log.append("Added \(added) topics — refreshing…")
                        await onExtended()
                        dismiss()
                        return
                    default: break
                    }
                }
            }
        } catch {
            self.error = "Couldn't reach the server: \(error.localizedDescription)"
        }
    }
}
