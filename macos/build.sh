#!/bin/bash
# Builds RoadmapAssistant.app (with the widget extension) and installs it to /Applications.
#
#   ./build.sh            build + install + relaunch
#   ./build.sh build      build only
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
APP="build/Build/Products/Release/RoadmapAssistant.app"

# Sign with your own Apple team: from the DEVELOPMENT_TEAM env var, or a
# gitignored macos/.dev-team file. Left empty, Xcode auto-selects when you have
# a single team. project.yml reads ${DEVELOPMENT_TEAM} at generate time.
export DEVELOPMENT_TEAM="${DEVELOPMENT_TEAM:-$( [ -f .dev-team ] && cat .dev-team || echo '' )}"

# project.yml is the source of truth; the .xcodeproj is regenerated from it and
# is not worth version-controlling.
command -v xcodegen >/dev/null || { echo "xcodegen missing: brew install xcodegen" >&2; exit 1; }
xcodegen generate

xcodebuild -project RoadmapAssistant.xcodeproj -scheme RoadmapAssistant -configuration Release \
  -derivedDataPath build -allowProvisioningUpdates build \
  | grep -E "error:|warning: [^ ]|BUILD (SUCCEEDED|FAILED)" || true

[[ -d "$APP" ]] || { echo "build produced no app bundle" >&2; exit 1; }
[[ "${1:-install}" == "build" ]] && { echo "built: $APP"; exit 0; }

# Quit the running copy before replacing it, or the copy silently half-fails.
pkill -f "RoadmapAssistant.app/Contents/MacOS/RoadmapAssistant" 2>/dev/null || true
sleep 1

rm -rf /Applications/RoadmapAssistant.app
cp -R "$APP" /Applications/

# Make LaunchServices/WidgetKit notice the new build immediately.
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister \
  -f /Applications/RoadmapAssistant.app 2>/dev/null || true

open -a /Applications/RoadmapAssistant.app
echo
echo "Installed to /Applications/RoadmapAssistant.app"
echo "  widget:  $(pluginkit -m -p com.apple.widgetkit-extension 2>/dev/null | grep -c roadmap-assistant || echo 0) registered"
echo "  add it:  right-click the desktop → Edit Widgets → search RoadmapAssistant"
