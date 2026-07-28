# Roadmap Assistant

Turn *"I want to learn X"* into a [roadmap.sh](https://roadmap.sh)-style learning
plan — then actually retain it. Roadmap Assistant runs locally, uses Claude to
design a phased curriculum with a prerequisite graph, researches **real** web
resources for every topic, writes visual lessons, and keeps what you learn from
evaporating with spaced repetition and a daily study session.

It runs at **http://localhost:3939**, starts on login, and comes with a native
macOS menu-bar app and widget.

![Home — your roadmaps, review count, and streak](web-home.png)

> [!NOTE]
> Not affiliated with roadmap.sh or Anthropic. Roadmap Assistant drives the
> `claude` CLI through the Claude Agent SDK; by default it uses your existing
> Claude Code login, or you can supply your own Anthropic API key in Settings.

## What it does

**1. Generate.** Describe a goal in prose. Claude designs phases → topics → a
prerequisite graph, then researches each topic on the live web for genuine
resources — videos, official docs, papers, repos, articles (URLs it actually saw
in search results, not hallucinated).

**2. Learn.** Each topic gets a full, visual lesson written by Opus at high
effort — flowcharts, sequence diagrams and charts carry the explanation, grounded
in and citing the resources found for that topic. Inline *"predict, then reveal"*
checks turn reading into active recall. Stuck? Ask a follow-up in the lesson's Q&A.

![A generated lesson — visual-first, with real diagrams](web-lesson.png)

**3. Retain.** Finishing a topic releases AI-generated flashcards and quiz
questions into an **SM-2 spaced-repetition** queue. A **Today** screen assembles
your daily session — reviews due, the next topic to learn (respecting
prerequisites), and topics that have gone *shaky* — while a per-topic **mastery**
score, derived from your actual review performance, tells you what you really
know versus what you merely checked off.

![Spaced-repetition review session](web-review.png)

### Also

- **Focus Plans** — commit to one or a few roadmaps at *N topics/day*, with a
  **weight per roadmap** (the daily topics split by weight) and an optional
  **focus period**. Keep several plans and switch between them. The Today screen
  leads with the active plan's topics for the day and the review cards due within
  its roadmaps, tracks your quota, days left, and overall progress — and the
  daily reminder nudges you toward it.
- **Practice projects** at the end of every phase — a hands-on build that turns
  "I read about it" into "I did it".
- **Export** any roadmap to Markdown, an Obsidian vault, or an Anki deck.
- **Extend** an existing roadmap with new phases without re-evaluating what's
  already there.
- **Bring your own model** — pick a different Claude model and effort per kind of
  work (cheap for gathering, the best model for lessons) in the Settings panel.
- **Optional proxy** — route Claude traffic through an HTTP or SOCKS5 proxy, with
  a live "Proxied" indicator.

## The native macOS app

A real SwiftUI app (not a web wrapper): a **menu-bar item** badged with your due
count, a **main window** with the full native UI — Today, the roadmap list and a
scrollable dependency graph, native lessons, and review — and a **WidgetKit**
extension for desktop and Notification Centre widgets. Only Mermaid diagrams use
a tiny embedded web view (there's no native Mermaid renderer); everything else is
native SwiftUI.

<!-- Native screenshots: run ./docs/capture-native.sh (see "Screenshots" below),
     then uncomment these once the images exist. -->
<!-- ![Today](native-today.png) -->
<!-- ![Roadmap](native-roadmap.png) -->
<!-- ![Lesson](native-lesson.png) -->

```bash
./macos/build.sh          # build, install to /Applications, relaunch
./macos/build.sh build    # build only
```

Then add the widget: right-click the desktop (or open Notification Centre) →
**Edit Widgets** → search *Roadmap Assistant*.

> [!TIP]
> The app builds with your own machine's signing, so it just runs. If you
> distribute a prebuilt `.app`, macOS Gatekeeper will block it as unsigned until
> it's notarized with an Apple Developer ID — building from source avoids that.

## Requirements

- **macOS** (for the native app and reminders; the web UI is cross-platform).
- **Node 22+** — uses the built-in `node:sqlite`, so there are no native modules
  to compile.
- **Claude access**, one of:
  - a logged-in Claude Code session (run `claude` once to log in) — generation
    bills against that subscription and **no API key is stored**; or
  - your own **Anthropic API key**, pasted into the app's **Settings** panel.
- For the native app only: `brew install xcodegen`.

## Quick start

```bash
git clone <your-fork-url> roadmap-assistant
cd roadmap-assistant
npm install
npm run build
./scripts/install-service.sh     # always-on: LaunchAgents for the server + reminders
./macos/build.sh                 # optional: the native menu-bar app + widget
```

Open **http://localhost:3939**, click **New roadmap**, and describe what you want
to learn. For development instead of the always-on service: `npm run dev`.

To route Claude through a proxy, set it when installing the service:

```bash
ROADMAP_PROXY=socks5://127.0.0.1:2080 ./scripts/install-service.sh
```

## How generation works

Generation is split in two so you get a usable roadmap in ~2 minutes instead of
waiting an hour for dozens of topics of web research:

| Stage | What | Tools | When |
|---|---|---|---|
| **A — skeleton** | Phases, topics, prerequisite edges | none | Blocking, streamed to the UI (~2 min) |
| **B — enrichment** | Study guide, 4–8 real resources, flashcards, quiz | `WebSearch`, `WebFetch` | Background queue, ~2.5 min/topic, one at a time |

Enrichment runs on **Claude Sonnet 5** (cheap enough for dozens of web-research
runs per roadmap); full **lessons** run on **Opus** at high effort. Both are
configurable per task in Settings. Background research runs **one topic at a
time, in reading order**, and pauses once plan usage reaches a ceiling (default
**60%**) so it never eats the session you want for real work — while anything you
click and wait for (a lesson, a question) always runs.

## Configuration

Open **Settings** (⌘, or the gear in the sidebar) to set:

- **API key & base URL** — leave blank to use your Claude Code login, or bill
  against your own Anthropic API key / gateway. The key is stored locally and
  never shown again once saved.
- **Research budget** — the usage % at which background research pauses.
- **Model & effort per task** — roadmap outline, gather resources, write lesson,
  answer questions, review cards, extend, practice projects.

Everything can also be set via environment variables in
`launchd/com.sina.roadmapassistant.plist` (re-run `./scripts/install-service.sh`
after editing):

| Variable | Default | Effect |
|---|---|---|
| `ROADMAP_MODEL` | `claude-sonnet-5` | Default model for most tasks |
| `ROADMAP_LESSON_MODEL` | `claude-opus-4-8` | Model for full lessons |
| `ROADMAP_EFFORT` | `high` | `low`/`medium`/`high`/`xhigh`/`max` |
| `ROADMAP_UTILIZATION_CEILING` | `60` | Pause background research at this % of plan usage |
| `ROADMAP_CONCURRENCY` | `1` | Topics researched at once |
| `ROADMAP_PROXY` | — | `socks5://…` (auto-bridged) or `http://…` |
| `ROADMAP_DB` | `data/roadmap-assistant.db` | Database location |

## Screenshots

The web screenshots above are captured with headless Chrome:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --window-size=1440,900 --force-device-scale-factor=2 \
  --screenshot=docs/web-home.png http://localhost:3939/
```

For the **native app**, a helper captures *only the app window* (never the rest
of your screen). Open the app to the screen you want, then:

```bash
./docs/capture-native.sh native-today      # → docs/native-today.png
```

Navigate the app to each screen and re-run with a new name (`native-roadmap`,
`native-lesson`, `native-review`), then uncomment the `docs/native-*.png` lines
near the top of this README.

## Spaced repetition

Standard SM-2. Grades map **Again** 2, **Hard** 3, **Good** 4, **Easy** 5. A
grade below 3 resets the interval to 1 day; otherwise intervals run
1 → 6 → `round(interval × ease)` with ease floored at 1.3. Cards are created
dormant and only enter the queue when their topic is marked **done**; un-checking
a topic re-sleeps only cards you've never reviewed, so real history survives a
mis-click.

## Project layout

```
app/                 Next.js app — web UI + /api routes (incl. /api/app/* for the native app)
lib/
  agent/             Claude Agent SDK wrappers: skeleton, enrich, lesson, cards, qa, extend, project
  queue.ts           background worker (research, lessons, cards, projects)
  queries.ts         every SQL statement; mastery + Today assembly
  settings.ts        per-task model / API key / threshold
  srs.ts             SM-2 scheduling
  socks-bridge.ts    SOCKS→HTTP CONNECT bridge for the Claude CLI
db/schema.sql        SQLite schema (node:sqlite)
macos/
  RoadmapAssistant/        the SwiftUI app
  RoadmapAssistantWidget/  the WidgetKit extension
  Shared/Snapshot.swift    shared model + /api/snapshot client
  project.yml              xcodegen project (source of truth; .xcodeproj is generated)
  build.sh                 build + install the app
scripts/
  install-service.sh       install/uninstall the LaunchAgents
  notify.mjs               macOS review reminder
launchd/                   LaunchAgent templates (server + reminders)
```

## Operating it

```bash
./scripts/install-service.sh              # install / reinstall (after npm run build)
./scripts/install-service.sh uninstall    # remove both agents
launchctl kickstart -k gui/$UID/com.sina.roadmapassistant   # restart after a rebuild
tail -f data/server.log | grep --line-buffered '\[queue'    # watch the research queue
curl -s localhost:3939/api/queue | jq                        # paused? why? current usage?
```

Data lives in `data/roadmap-assistant.db` (gitignored). Deleting it resets
everything.

## License

MIT — see [LICENSE](../LICENSE).
