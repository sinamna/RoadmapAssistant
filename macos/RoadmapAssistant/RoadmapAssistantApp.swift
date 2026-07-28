import SwiftUI
import WidgetKit

@main
struct RoadmapAssistantApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        // Main window: native SwiftUI. Only lesson bodies are web-rendered,
        // because Mermaid diagrams have no native renderer.
        Window("Roadmap Assistant", id: "main") {
            ContentView()
                .environmentObject(model)
                .frame(minWidth: 940, minHeight: 620)
        }
        .defaultSize(width: 1240, height: 860)

        // Standard macOS Settings window (⌘,). Runs its own thin Store; the
        // server owns the state either way.
        Settings {
            SettingsPage()
        }

        MenuBarExtra {
            MenuBarPanel().environmentObject(model)
        } label: {
            // Badge the icon with the due count so it's glanceable without
            // opening anything.
            HStack(spacing: 3) {
                Image(systemName: model.due > 0 ? "books.vertical.fill" : "books.vertical")
                if model.due > 0 { Text("\(model.due)") }
            }
        }
        .menuBarExtraStyle(.window)
    }
}

/// Shared state for the menu bar and window. Polls the snapshot endpoint and
/// keeps the widget in step.
@MainActor
final class AppModel: ObservableObject {
    @Published private(set) var result: SnapshotResult?
    @Published var reloadToken = 0

    var snapshot: Snapshot { result?.snapshot ?? .empty }
    var due: Int { result?.snapshot.due ?? 0 }
    var isLive: Bool { result?.isLive ?? false }

    private var timer: Timer?

    init() {
        Task { await refresh() }
        // Poll often enough that the activity row tracks the model's searches.
        // The server is local, so this is cheap; it backs off when idle.
        schedule(every: 15)
    }

    /// Re-arms the poll timer. Fast while research is running so the activity
    /// row stays live, slow when idle so the app isn't needlessly chatty.
    private func schedule(every seconds: TimeInterval) {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.refresh() }
        }
    }

    func refresh() async {
        let previousDue = result?.snapshot.due
        result = await SnapshotLoader.load()

        // Nudge the widget when the number it displays has actually changed,
        // rather than on every poll.
        if let now = result?.snapshot.due, now != previousDue {
            WidgetCenter.shared.reloadAllTimelines()
        }

        let busy = result?.snapshot.research.current != nil
        if busy != wasBusy {
            wasBusy = busy
            schedule(every: busy ? 5 : 15)
        }
    }

    private var wasBusy = false

    func open(_ url: URL) {
        NSWorkspace.shared.open(url)
    }
}
