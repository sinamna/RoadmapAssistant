#!/bin/bash
# Capture ONLY the Roadmap Assistant window — never the rest of your screen.
#
# It finds the app's window by id and hands that single id to `screencapture -l`,
# so whatever else is open (other apps, private windows) is never in frame.
#
#   ./docs/capture-native.sh [name]      # default name: "native"
#   ./docs/capture-native.sh native-today
#
# Open the app to the screen you want first. macOS will ask for Screen Recording
# permission the first time; grant it to your terminal.
set -euo pipefail

NAME="${1:-native}"
DIR="$(cd "$(dirname "$0")" && pwd)"
OUT="$DIR/$NAME.png"

# Largest on-screen window owned by Roadmap Assistant (its main window).
ID="$(swift - <<'SWIFT'
import CoreGraphics
import Foundation
let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
var best = -1, bestArea = 0.0
for w in list {
    guard ((w[kCGWindowOwnerName as String] as? String) ?? "").contains("RoadmapAssistant") else { continue }
    guard ((w[kCGWindowLayer as String] as? Int) ?? 1) == 0 else { continue }   // normal windows only
    let b = (w[kCGWindowBounds as String] as? [String: Any]) ?? [:]
    let area = ((b["Width"] as? Double) ?? 0) * ((b["Height"] as? Double) ?? 0)
    if area > bestArea { bestArea = area; best = (w[kCGWindowNumber as String] as? Int) ?? -1 }
}
print(best)
SWIFT
)"

if [ "${ID:-. -1}" = "-1" ] || [ -z "${ID:-}" ]; then
  echo "No Roadmap Assistant window found. Open the app's main window and try again." >&2
  exit 1
fi

# -o: no window shadow   -x: no capture sound   -l: capture just this window
screencapture -o -x -l "$ID" "$OUT"
echo "saved $OUT"
