import SwiftUI

/// The practice build that closes a phase, shown at the end of its section.
struct ProjectCard: View {
    let project: Project
    var onToggle: (String, Bool) -> Void

    @State private var expanded = false

    var body: some View {
        if project.isPending {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Designing a practice project for this phase…")
                    .font(.caption).foregroundStyle(.secondary)
                Spacer()
            }
            .padding(11)
            .background(.quaternary.opacity(0.18), in: .rect(cornerRadius: 8))
        } else {
            VStack(alignment: .leading, spacing: 0) {
                Button { expanded.toggle() } label: {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: project.isComplete ? "checkmark.seal.fill" : "hammer.fill")
                            .foregroundStyle(project.isComplete ? Color.green : Color.orange)

                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text("PRACTICE PROJECT")
                                    .font(.system(size: 9, weight: .semibold))
                                    .foregroundStyle(Color.orange)
                                if let h = project.estHours {
                                    Text("~\(Int(h))h")
                                        .font(.system(size: 9)).foregroundStyle(.secondary)
                                }
                            }
                            Text(project.title).font(.callout.weight(.semibold))
                                .fixedSize(horizontal: false, vertical: true)
                            if !project.pitch.isEmpty {
                                Text(project.pitch)
                                    .font(.caption).foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }

                        Spacer(minLength: 6)

                        if !project.tasks.isEmpty {
                            Text("\(project.doneCount)/\(project.tasks.count)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(project.isComplete ? Color.green : .secondary)
                        }
                        Image(systemName: expanded ? "chevron.down" : "chevron.right")
                            .font(.caption2).foregroundStyle(.tertiary)
                    }
                    .padding(13)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)

                if !project.tasks.isEmpty {
                    ProgressView(
                        value: Double(project.doneCount),
                        total: Double(project.tasks.count)
                    )
                    .controlSize(.small)
                    .tint(project.isComplete ? .green : .orange)
                    .padding(.horizontal, 13)
                }

                if expanded {
                    Divider().padding(.top, 10)
                    VStack(alignment: .leading, spacing: 11) {
                        if !project.briefMd.isEmpty {
                            MarkdownView(markdown: project.briefMd)
                                .font(.callout)
                        }

                        Text("CHECKLIST")
                            .font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)

                        ForEach(project.tasks) { task in
                            HStack(alignment: .top, spacing: 8) {
                                Toggle("", isOn: Binding(
                                    get: { task.done },
                                    set: { onToggle(task.id, $0) }
                                ))
                                .toggleStyle(.checkbox).labelsHidden()

                                VStack(alignment: .leading, spacing: 2) {
                                    Text("\(task.idx + 1). \(task.text)")
                                        .font(.callout)
                                        .strikethrough(task.done)
                                        .foregroundStyle(task.done ? .secondary : .primary)
                                        .fixedSize(horizontal: false, vertical: true)
                                    if !task.hint.isEmpty && !task.done {
                                        Text("↳ \(task.hint)")
                                            .font(.caption).foregroundStyle(.secondary)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                                Spacer()
                            }
                        }

                        if !project.stretch.isEmpty {
                            Divider()
                            (Text("Stretch · ").font(.caption.weight(.semibold)).foregroundStyle(Color.orange)
                                + Text(project.stretch).font(.caption).foregroundStyle(.secondary))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(13)
                }
            }
            .background(.quaternary.opacity(0.2), in: .rect(cornerRadius: 10))
            .overlay(
                RoundedRectangle(cornerRadius: 10)
                    .stroke(project.isComplete ? Color.green.opacity(0.4) : Color.orange.opacity(0.3))
            )
        }
    }

}
