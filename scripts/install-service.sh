#!/bin/bash
# Installs (or reinstalls) the RoadmapAssistant LaunchAgents so the site is always at
# http://localhost:3939 and review reminders fire hourly.
#
#   ./scripts/install-service.sh            install / reinstall
#   ./scripts/install-service.sh uninstall  remove both agents
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
NODE="$(command -v node)"
NODE_DIR="$(dirname "$NODE")"
LABELS=(com.sina.roadmapassistant com.sina.roadmapassistant.notify)

if [[ "${1:-}" == "uninstall" ]]; then
  for label in "${LABELS[@]}"; do
    launchctl bootout "gui/$UID/$label" 2>/dev/null || true
    rm -f "$AGENTS/$label.plist"
    echo "removed $label"
  done
  exit 0
fi

[[ -d "$ROOT/.next" ]] || { echo "No production build found. Run: npm run build" >&2; exit 1; }

mkdir -p "$AGENTS" "$ROOT/data"

for label in "${LABELS[@]}"; do
  sed -e "s|__ROOT__|$ROOT|g" \
      -e "s|__NODE__|$NODE|g" \
      -e "s|__NODE_DIR__|$NODE_DIR|g" \
      -e "s|__HOME__|$HOME|g" \
      -e "s|__PROXY__|${ROADMAP_PROXY:-}|g" \
      "$ROOT/launchd/$label.plist" > "$AGENTS/$label.plist"

  # bootout first so a reinstall picks up the new plist.
  launchctl bootout "gui/$UID/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$UID" "$AGENTS/$label.plist"
  echo "loaded $label"
done

echo
echo "RoadmapAssistant is now always on at http://localhost:3939"
echo "  logs:      $ROOT/data/server.log"
echo "  status:    launchctl print gui/$UID/com.sina.roadmapassistant | grep state"
echo "  uninstall: ./scripts/install-service.sh uninstall"
