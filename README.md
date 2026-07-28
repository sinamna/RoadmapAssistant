# 📚 Roadmap Assistant

**I got tired of bookmarking courses I never finished — so I built an AI that turns "I want to learn X" into a real plan, teaches it to me, and makes sure I actually remember it.**

It runs locally on your Mac, thinks with Claude (or OpenAI), and never lets a topic quietly evaporate.

![Roadmap Assistant — the Today screen](docs/shot-today.png)

---

## 🌅 Your day, in one place

Open the app and the **Today** screen tells you exactly what to do right now — the topics on your plan for today, the review cards that are due, the next thing to learn, and any topics that have gone shaky. One obvious place to start beats a wall of bookmarks.

---

## What it does

Most learning tools do one of three things. This does all three, and connects them:

### 1. 🗺️ It plans
Describe a goal in plain English — *"become an AI engineer who can ship RAG and agents in production."* It designs a phased curriculum with a prerequisite graph, then **researches every topic on the live web** for real videos, docs, papers, and repos — actual links it found, not hallucinated ones.

### 2. 📖 It teaches
Each topic gets a full, **visual lesson** — flowcharts, sequence diagrams, and charts do the explaining, grounded in the sources it found. Inline *"predict, then reveal"* checks make you think instead of skim, and you can ask follow-up questions right inside the lesson.

![A generated lesson with diagrams](docs/shot-lesson.png)

### 3. 🧠 It makes it stick
Finishing a topic drops AI-generated flashcards and quiz questions into a **spaced-repetition** queue (SM-2). A **mastery score** — computed from how you actually perform in review, not a "done" checkbox — tells you what you truly know versus what you only marked complete.

![Spaced-repetition review](docs/shot-review.png)

---

## The parts I'm most happy with

**A daily rhythm.** Set a *Focus Plan* — a couple of roadmaps at N topics/day — and every morning it hands you the day's topics and the reviews that are due, with a reminder to match. Consistency beats intensity.

![Focus plans](docs/shot-focus.png)

**Bring your own brain.** Pick a different model per task — a cheap one for gathering, the best one for writing lessons — and use your **Claude subscription, an Anthropic key, or an OpenAI key**. Background research even pauses itself before it eats your session's usage.

![Settings — a model per task](docs/shot-settings.png)

---

## 🚀 Get it running on your Mac

It's a local app — a small always-on server on `localhost:3939`, plus an optional native menu-bar app. Everything stays on your machine.

### 1. Prerequisites

- **macOS** (for the native app + reminders; the web UI works anywhere)
- **[Node](https://nodejs.org) 22 or newer** — uses the built-in SQLite, so there's nothing to compile
- **Claude access**, one of:
  - the **[Claude Code](https://claude.com/claude-code) CLI, logged in** — run `claude` once and sign in; generation bills against that subscription and no key is stored, **or**
  - your own **Anthropic API key** (or an **OpenAI key**), which you paste into the app's Settings later
- For the native app only: **[xcodegen](https://github.com/yonaskolb/XcodeGen)** — `brew install xcodegen`

Check Node:

```bash
node --version   # should print v22 or higher
```

### 2. Install & start

```bash
git clone https://github.com/sinamna/RoadmapAssistant.git
cd RoadmapAssistant
npm install
npm run build
./scripts/install-service.sh      # starts the always-on server + daily reminders (launchd)
```

Now open **http://localhost:3939** and click **New roadmap**. That's it — the site is running and will restart itself on login.

> **Just trying it out?** Skip the service and run `npm run dev` instead — it serves the same UI at `localhost:3939` while you have the terminal open.

### 3. (Optional) Install the native app

A Mac menu-bar app with a due-count badge and a desktop/Notification-Centre widget:

```bash
./macos/build.sh                  # builds, installs to /Applications, and launches it
```

Add the widget: right-click the desktop (or open Notification Centre) → **Edit Widgets** → search *Roadmap Assistant*.

> It's signed with your own machine, so it just runs. (A prebuilt `.app` downloaded from elsewhere would be blocked by Gatekeeper until notarized — building from source avoids that.) If you have more than one Apple team, set yours with `export DEVELOPMENT_TEAM=XXXXXXXXXX` before building, or drop it in `macos/.dev-team`.

### 4. Choose your model (optional)

Open **Settings** (⚙ in the web sidebar, or ⌘, in the native app) to:

- paste an **Anthropic** or **OpenAI** API key (leave blank to use your Claude Code login),
- pick a **model + effort per task** — e.g. a cheap model for gathering, `claude-opus-5` or `gpt-5` for lessons,
- set the **usage threshold** at which background research pauses.

The provider is chosen automatically from the model id (`claude-*` → Anthropic, `gpt-*` / `o*` → OpenAI).

### Managing it

```bash
launchctl kickstart -k gui/$UID/com.sina.roadmapassistant   # restart after an update
tail -f data/server.log | grep --line-buffered '\[queue'    # watch the research queue
./scripts/install-service.sh uninstall                       # remove the background service
```

Your data lives in `data/roadmap-assistant.db` (git-ignored). Delete it to start fresh.

To route Claude/OpenAI traffic through a proxy, set it when installing the service:

```bash
ROADMAP_PROXY=socks5://127.0.0.1:2080 ./scripts/install-service.sh
```

---

## Under the hood

- **Next.js + SQLite**, one always-on local process (`localhost:3939`)
- **Claude Agent SDK** with live `WebSearch` / `WebFetch` — the reason the resources are real — plus an **OpenAI** path for GPT / o-series models
- A native **macOS app** (SwiftUI menu-bar app + WidgetKit widget) *and* a full web UI, sharing the same backend
- Two-stage generation so a roadmap is usable in ~2 minutes instead of an hour
- Everything runs on your machine; nothing is sent anywhere but the model you choose

📖 **Deeper docs** — architecture, the two-stage generation, proxying, the usage budget, and the SRS internals — live in **[docs/TECHNICAL.md](docs/TECHNICAL.md)**.

---

## Why local, why now

I wanted something that felt like a patient tutor who remembers where I left off — not another tab I'd abandon. Building it end-to-end (curriculum design → real research → visual lessons → spaced repetition → a native app) turned out to be a great tour of what today's models can actually do when you wire them into a real workflow.

*Built with [Claude Code](https://claude.com/claude-code). MIT licensed — see [LICENSE](LICENSE).*

---

<details>
<summary>📋 A LinkedIn caption you can copy</summary>

> I kept starting online courses and never finishing them, so I built my own AI learning tool. 🧠
>
> You describe what you want to learn → it designs a phased roadmap, finds *real* resources on the web, writes visual lessons with diagrams, and turns everything into spaced-repetition flashcards so you actually remember it.
>
> It runs locally on my Mac (native menu-bar app + web UI), thinks with Claude or OpenAI, and gives me a "Today" screen every morning: the topics to learn and the reviews that are due.
>
> The most fun part was wiring today's models into a real end-to-end workflow — curriculum design, live web research, visual explainers, and a mastery score based on how you actually perform in review, not a checkbox.
>
> #buildinpublic #AI #LLM #learning #SwiftUI #NextJS

</details>
