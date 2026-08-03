import SwiftUI
import WebKit

/// A native SwiftUI Markdown renderer.
///
/// Lessons, guides and Q&A answers are all Markdown; rendering them natively
/// (rather than in a WKWebView) keeps the app's look consistent and avoids the
/// split-view/theming problems the web-embedded lesson had. The one thing with
/// no native equivalent is a Mermaid diagram, so those — and only those — render
/// in a compact per-diagram web view that loads the locally-served mermaid.js.

// MARK: - Block model

private enum Block: Identifiable {
    case heading(level: Int, text: String)
    case paragraph(String)
    case bullets([String])
    case numbered([String])
    case code(language: String, text: String)
    case mermaid(String)
    case check(question: String, answer: String)
    case table(headers: [String], rows: [[String]])
    case quote(String)
    case divider

    var id: String {
        switch self {
        case .heading(let l, let t): "h\(l)-\(t.hashValue)"
        case .paragraph(let t): "p-\(t.hashValue)"
        case .bullets(let items): "ul-\(items.hashValue)"
        case .numbered(let items): "ol-\(items.hashValue)"
        case .code(_, let t): "code-\(t.hashValue)"
        case .mermaid(let t): "mmd-\(t.hashValue)"
        case .check(let q, _): "chk-\(q.hashValue)"
        case .table(let h, let r): "tbl-\(h.hashValue)-\(r.count)"
        case .quote(let t): "q-\(t.hashValue)"
        case .divider: "hr-\(UUID().uuidString)"
        }
    }
}

// MARK: - View

struct MarkdownView: View {
    let markdown: String

    private var blocks: [Block] { MarkdownParser.parse(markdown) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(blocks) { block in
                blockView(block)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func blockView(_ block: Block) -> some View {
        switch block {
        case .heading(let level, let text):
            headingView(level, text)

        case .paragraph(let text):
            InlineText(text)
                .fixedSize(horizontal: false, vertical: true)

        case .bullets(let items):
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .top, spacing: 8) {
                        Text("•").foregroundStyle(.secondary)
                        InlineText(item).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }

        case .numbered(let items):
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                    HStack(alignment: .top, spacing: 8) {
                        Text("\(i + 1).").monospacedDigit().foregroundStyle(.secondary)
                        InlineText(item).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }

        case .code(_, let text):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(text)
                    .font(.system(size: 12.5, design: .monospaced))
                    .textSelection(.enabled)
                    .padding(11)
            }
            .background(.black.opacity(0.28), in: .rect(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(.quaternary))

        case .mermaid(let src):
            MermaidDiagram(source: src)

        case .check(let question, let answer):
            CheckBlock(question: question, answer: answer)

        case .table(let headers, let rows):
            MarkdownTable(headers: headers, rows: rows)

        case .quote(let text):
            HStack(spacing: 0) {
                Rectangle().fill(Color.orange).frame(width: 3)
                InlineText(text)
                    .padding(.leading, 10).padding(.vertical, 2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .background(.quaternary.opacity(0.18))
            .clipShape(.rect(cornerRadius: 6))

        case .divider:
            Divider().padding(.vertical, 4)
        }
    }

    private func headingView(_ level: Int, _ text: String) -> some View {
        let font: Font = switch level {
        case 1: .title.weight(.bold)
        case 2: .title2.weight(.semibold)
        case 3: .title3.weight(.semibold)
        default: .headline
        }
        return InlineText(text, baseFont: font)
            .padding(.top, level <= 2 ? 8 : 3)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - Inline formatting

/// Renders inline Markdown (bold, italic, `code`, links) via AttributedString.
private struct InlineText: View {
    let raw: String
    var baseFont: Font?

    init(_ raw: String, baseFont: Font? = nil) {
        self.raw = raw
        self.baseFont = baseFont
    }

    var body: some View {
        Text(attributed)
            .font(baseFont)
            .textSelection(.enabled)
            .tint(.blue)
    }

    private var attributed: AttributedString {
        // Full inline markdown; keep whitespace so wrapping looks natural.
        if var a = try? AttributedString(
            markdown: raw,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        ) {
            // Monospace any inline code runs (AttributedString marks them).
            for run in a.runs where run.inlinePresentationIntent == .code {
                a[run.range].font = .system(.callout, design: .monospaced)
            }
            return a
        }
        return AttributedString(raw)
    }
}

// MARK: - Table

/// Renders a markdown table with a real SwiftUI `Grid`, which sizes itself to
/// the full content — no nested horizontal ScrollView guessing its own height
/// (the old approach measured before cells wrapped and clipped the last rows).
/// Columns share the available width and cells wrap, so wide tables grow taller
/// instead of overflowing or being cut off.
private struct MarkdownTable: View {
    let headers: [String]
    let rows: [[String]]

    private var columns: Int { max(1, headers.count) }

    var body: some View {
        Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
            GridRow { cells(headers, header: true, zebra: false) }
            ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                Divider().gridCellColumns(columns)
                GridRow { cells(normalized(r), header: false, zebra: i % 2 == 1) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.quaternary.opacity(0.10), in: .rect(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(.quaternary))
        .clipShape(.rect(cornerRadius: 8))
        // Take the grid's ideal (full) height; only the width is flexible.
        .fixedSize(horizontal: false, vertical: true)
    }

    /// Pad or trim a data row to the header's column count so the grid stays rectangular.
    private func normalized(_ r: [String]) -> [String] {
        if r.count == columns { return r }
        if r.count < columns { return r + Array(repeating: "", count: columns - r.count) }
        return Array(r.prefix(columns))
    }

    @ViewBuilder
    private func cells(_ cells: [String], header: Bool, zebra: Bool) -> some View {
        ForEach(Array(cells.enumerated()), id: \.offset) { _, cell in
            InlineText(cell, baseFont: header ? .callout.weight(.semibold) : .callout)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 11).padding(.vertical, 7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(header ? AnyShapeStyle(.quaternary.opacity(0.22))
                            : zebra ? AnyShapeStyle(.quaternary.opacity(0.07))
                            : AnyShapeStyle(.clear))
        }
    }
}

// MARK: - Mermaid diagram (the one web-rendered element)

/// Renders a single Mermaid diagram to SVG in a compact web view, sized to its
/// content. Mermaid.js is served by the local app server, so this works offline
/// and matches the app theme.
struct MermaidDiagram: View {
    let source: String
    @State private var height: CGFloat = 80
    @State private var failed = false

    var body: some View {
        Group {
            if failed {
                // Fall back to showing the source rather than a blank box.
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(source)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .padding(10)
                }
                .background(.quaternary.opacity(0.15), in: .rect(cornerRadius: 8))
            } else {
                MermaidWeb(source: source, onHeight: { height = max(60, $0) }, onFail: { failed = true })
                    .frame(height: height)
            }
        }
        .frame(maxWidth: .infinity)
        .background(Color.black.opacity(0.22), in: .rect(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(.quaternary))
    }
}

/// A WKWebView that never eats scroll: the diagram is sized to fit and never
/// scrolls internally, so wheel events are forwarded to the enclosing SwiftUI
/// ScrollView instead of being swallowed when the pointer is over a diagram.
private final class PassthroughWebView: WKWebView {
    override func scrollWheel(with event: NSEvent) {
        nextResponder?.scrollWheel(with: event)
    }
}

private struct MermaidWeb: NSViewRepresentable {
    let source: String
    var onHeight: (CGFloat) -> Void
    var onFail: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onHeight: onHeight, onFail: onFail) }

    func makeNSView(context: Context) -> WKWebView {
        // Register the height/fail message handlers on the configuration BEFORE
        // loading — the diagram script posts its height as soon as it renders,
        // which can be before any post-load hook would run.
        let config = WKWebViewConfiguration()
        config.userContentController.add(context.coordinator, name: "height")
        config.userContentController.add(context.coordinator, name: "fail")

        let web = PassthroughWebView(frame: .zero, configuration: config)
        web.setValue(false, forKey: "drawsBackground")
        web.loadHTMLString(html, baseURL: RoadmapAssistant.baseURL)
        return web
    }

    func updateNSView(_ web: WKWebView, context: Context) {}

    /// Loads mermaid from the local server, renders the source, and posts the
    /// rendered height back so SwiftUI can size the frame.
    private var html: String {
        let escaped = source
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "`", with: "\\`")
            .replacingOccurrences(of: "$", with: "\\$")
        return """
        <!doctype html><html><head><meta charset="utf-8">
        <style>
          html,body{margin:0;padding:0;background:transparent;overflow:hidden}
          #d{padding:14px;display:flex;justify-content:center}
          #d svg{max-width:100%;height:auto}
        </style></head>
        <body><div id="d"></div>
        <script src="/mermaid.min.js"></script>
        <script>
          let lastH = 0, timer = null;
          const report = () => {
            const el = document.getElementById('d');
            const svg = el.querySelector('svg');
            // Prefer the SVG's own laid-out height; fall back to the container.
            const h = Math.ceil((svg ? svg.getBoundingClientRect().height : 0) + 28)
                      || el.scrollHeight;
            // Only post on a real change, so a resize drag doesn't spam messages.
            if (h > 0 && h !== lastH) {
              lastH = h;
              window.webkit?.messageHandlers?.height?.postMessage(h);
            }
          };
          // Coalesce bursts of resize callbacks. setTimeout (not
          // requestAnimationFrame) so it still fires when the web view isn't
          // actively painting.
          const scheduleReport = () => {
            if (timer) return;
            timer = setTimeout(() => { timer = null; report(); }, 60);
          };
          (async () => {
            try {
              mermaid.initialize({ startOnLoad:false, theme:'dark', securityLevel:'strict',
                fontFamily:'ui-sans-serif, system-ui, sans-serif',
                themeVariables:{ background:'transparent', primaryColor:'#1b2129',
                  primaryTextColor:'#e6edf3', primaryBorderColor:'#46536a',
                  lineColor:'#5d6e88', secondaryColor:'#21262d', tertiaryColor:'#161b22' } });
              const { svg } = await mermaid.render('g', `\(escaped)`);
              const box = document.getElementById('d');
              box.innerHTML = svg;
              // getBoundingClientRect forces layout, so measure synchronously now…
              report();
              // …and again after fonts/box metrics settle.
              setTimeout(report, 250);
              // The SVG scales with the web view's width (max-width:100%,
              // height:auto), so its height changes whenever the window resizes.
              // A ResizeObserver re-reports on every relayout, keeping the
              // SwiftUI frame in step instead of clipping or leaving a gap.
              const svgEl = box.querySelector('svg');
              if (svgEl && window.ResizeObserver) {
                new ResizeObserver(scheduleReport).observe(svgEl);
              }
            } catch (e) {
              window.webkit?.messageHandlers?.fail?.postMessage(String(e));
            }
          })();
        </script></body></html>
        """
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        let onHeight: (CGFloat) -> Void
        let onFail: () -> Void
        init(onHeight: @escaping (CGFloat) -> Void, onFail: @escaping () -> Void) {
            self.onHeight = onHeight
            self.onFail = onFail
        }

        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
            switch message.name {
            case "height":
                if let n = message.body as? NSNumber { onHeight(CGFloat(truncating: n)) }
            case "fail":
                onFail()
            default:
                break
            }
        }
    }
}

// MARK: - Parser

private enum MarkdownParser {
    static func parse(_ md: String) -> [Block] {
        var blocks: [Block] = []
        let lines = md.components(separatedBy: "\n")
        var i = 0

        func flushParagraph(_ buffer: inout [String]) {
            let text = buffer.joined(separator: " ").trimmingCharacters(in: .whitespaces)
            if !text.isEmpty { blocks.append(.paragraph(text)) }
            buffer = []
        }

        var para: [String] = []

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            // Fenced code / mermaid
            if trimmed.hasPrefix("```") {
                flushParagraph(&para)
                let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var body: [String] = []
                i += 1
                while i < lines.count && !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                    body.append(lines[i]); i += 1
                }
                i += 1 // closing fence
                let text = body.joined(separator: "\n")
                switch lang.lowercased() {
                case "mermaid":
                    blocks.append(.mermaid(text))
                case "check":
                    // Active-recall block: "Q: …" then "A: …" (answer may span lines).
                    if let c = parseCheck(text) { blocks.append(c) }
                    else { blocks.append(.code(language: lang, text: text)) }
                default:
                    blocks.append(.code(language: lang, text: text))
                }
                continue
            }

            // Blank line ends a paragraph
            if trimmed.isEmpty {
                flushParagraph(&para)
                i += 1
                continue
            }

            // Headings
            if let h = headingLevel(trimmed) {
                flushParagraph(&para)
                blocks.append(.heading(level: h, text: String(trimmed.drop(while: { $0 == "#" })).trimmingCharacters(in: .whitespaces)))
                i += 1
                continue
            }

            // Horizontal rule
            if trimmed == "---" || trimmed == "***" || trimmed == "___" {
                flushParagraph(&para)
                blocks.append(.divider)
                i += 1
                continue
            }

            // Blockquote
            if trimmed.hasPrefix(">") {
                flushParagraph(&para)
                var quote: [String] = []
                while i < lines.count && lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
                    quote.append(String(lines[i].trimmingCharacters(in: .whitespaces).dropFirst()).trimmingCharacters(in: .whitespaces))
                    i += 1
                }
                blocks.append(.quote(quote.joined(separator: " ")))
                continue
            }

            // Table (a header row followed by a |---|--- separator)
            if trimmed.hasPrefix("|"), i + 1 < lines.count,
               lines[i + 1].trimmingCharacters(in: .whitespaces).contains("-"),
               lines[i + 1].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
                flushParagraph(&para)
                let headers = cells(trimmed)
                i += 2 // header + separator
                var rows: [[String]] = []
                while i < lines.count && lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
                    rows.append(cells(lines[i].trimmingCharacters(in: .whitespaces)))
                    i += 1
                }
                blocks.append(.table(headers: headers, rows: rows))
                continue
            }

            // Bullet list
            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") {
                flushParagraph(&para)
                var items: [String] = []
                while i < lines.count {
                    let t = lines[i].trimmingCharacters(in: .whitespaces)
                    guard t.hasPrefix("- ") || t.hasPrefix("* ") else { break }
                    items.append(String(t.dropFirst(2)))
                    i += 1
                }
                blocks.append(.bullets(items))
                continue
            }

            // Numbered list
            if let m = trimmed.range(of: #"^\d+\.\s"#, options: .regularExpression) {
                flushParagraph(&para)
                var items: [String] = []
                while i < lines.count {
                    let t = lines[i].trimmingCharacters(in: .whitespaces)
                    guard let r = t.range(of: #"^\d+\.\s"#, options: .regularExpression) else { break }
                    items.append(String(t[r.upperBound...]))
                    i += 1
                }
                _ = m
                blocks.append(.numbered(items))
                continue
            }

            // Otherwise accumulate into a paragraph
            para.append(trimmed)
            i += 1
        }
        flushParagraph(&para)
        return blocks
    }

    private static func headingLevel(_ line: String) -> Int? {
        guard line.hasPrefix("#") else { return nil }
        let hashes = line.prefix(while: { $0 == "#" }).count
        guard hashes <= 6, line.dropFirst(hashes).first == " " else { return nil }
        return hashes
    }

    private static func cells(_ row: String) -> [String] {
        var s = row
        if s.hasPrefix("|") { s.removeFirst() }
        if s.hasSuffix("|") { s.removeLast() }
        return s.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }

    /// Parses a ```check body of "Q: …" then "A: …" into a check block. The
    /// answer may span multiple lines; everything after the A: marker is it.
    static func parseCheck(_ text: String) -> Block? {
        let lines = text.components(separatedBy: "\n")
        var question = ""
        var answerLines: [String] = []
        var inAnswer = false
        for line in lines {
            let t = line.trimmingCharacters(in: .whitespaces)
            if !inAnswer, t.lowercased().hasPrefix("q:") {
                question = String(t.dropFirst(2)).trimmingCharacters(in: .whitespaces)
            } else if t.lowercased().hasPrefix("a:") {
                inAnswer = true
                answerLines.append(String(t.dropFirst(2)).trimmingCharacters(in: .whitespaces))
            } else if inAnswer {
                answerLines.append(line)
            } else if question.isEmpty && !t.isEmpty {
                question = t // tolerate a bare question with no Q: prefix
            }
        }
        let answer = answerLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !answer.isEmpty else { return nil }
        return .check(question: question, answer: answer)
    }
}

// MARK: - Active-recall check block

/// A "predict then reveal" prompt inside a lesson: the question is always shown,
/// the answer is hidden until tapped, so the reader retrieves before confirming.
private struct CheckBlock: View {
    let question: String
    let answer: String
    @State private var revealed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "brain.head.profile")
                    .font(.callout).foregroundStyle(Color.purple)
                VStack(alignment: .leading, spacing: 2) {
                    Text("CHECK YOURSELF")
                        .font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.purple)
                    InlineText(question, baseFont: .callout.weight(.medium))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            if revealed {
                Divider()
                MarkdownView(markdown: answer)
                    .font(.callout)
                    .transition(.opacity)
            } else {
                Button {
                    withAnimation(.easeOut(duration: 0.15)) { revealed = true }
                } label: {
                    Label("Predict, then reveal", systemImage: "eye")
                        .font(.caption.weight(.medium))
                        .padding(.horizontal, 10).padding(.vertical, 5)
                        .background(Color.purple.opacity(0.14), in: .capsule)
                        .foregroundStyle(Color.purple)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.purple.opacity(0.07), in: .rect(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.purple.opacity(0.28)))
    }
}
