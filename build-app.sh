#!/bin/bash
# Builds Taryl.app: a double-clickable Mac app. Opening it starts Taryl's helper (server.py) in
# the background and shows the page in its own Chrome window. Files you import are kept in the
# imported/ folder next to this script. Re-run after editing the page, server.py or icon.svg.
set -euo pipefail
cd "$(dirname "$0")"

APP="Taryl.app"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# --- page: build it first, so a failed build leaves the previous Taryl.app in place ---
command -v npm >/dev/null || { echo "Building Taryl needs Node.js, for example: brew install node" >&2; exit 1; }
[ -d node_modules ] || npm ci
npm run build

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp -R dist "$APP/Contents/Resources/web"
cp server.py "$APP/Contents/Resources/server.py"
mkdir -p imported
echo "$(pwd)/imported" > "$APP/Contents/Resources/imported-path"
find dist server.py -type f | LC_ALL=C sort | tr '\n' '\0' | xargs -0 cat | shasum | cut -c1-12 > "$APP/Contents/Resources/build-id"

# --- icon: render icon.svg with headless Chrome, then pack an .icns ---
if [ -x "$CHROME" ] && [ -f icon.svg ]; then
  printf '<html><body style="margin:0;background:transparent">%s</body></html>' "$(cat icon.svg)" > "$TMP/icon.html"
  "$CHROME" --headless --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --window-size=1024,1024 --screenshot="$TMP/icon.png" "file://$TMP/icon.html" >/dev/null 2>&1 || true
  if [ -f "$TMP/icon.png" ]; then
    SET="$TMP/Taryl.iconset"; mkdir -p "$SET"
    for s in 16 32 128 256 512; do
      sips -z $s $s "$TMP/icon.png" --out "$SET/icon_${s}x${s}.png" >/dev/null
      sips -z $((s*2)) $((s*2)) "$TMP/icon.png" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
    done
    iconutil -c icns "$SET" -o "$APP/Contents/Resources/Taryl.icns"
  fi
fi

# --- launcher ---
cat > "$APP/Contents/MacOS/Taryl" <<'SH'
#!/bin/bash
R="$(cd "$(dirname "$0")/../Resources" && pwd)"
PORT=47811
URL="http://127.0.0.1:$PORT/"
# imported/ next to Taryl.app wins, so renaming or moving the project folder just works;
# the path stored at build time is only a fallback for when the app itself was moved elsewhere.
NEXT_TO_APP="$(cd "$R/../../.." && pwd)/imported"
if [ -d "$NEXT_TO_APP" ]; then IMPORTED="$NEXT_TO_APP"; else IMPORTED="$(cat "$R/imported-path")"; fi
# the helper's id covers the folder too, so a helper still serving another folder gets restarted
BUILD="$(cat "$R/build-id")-$(printf '%s' "$IMPORTED" | shasum | cut -c1-8)"
ping() { curl -s -m 1 "${URL}api/ping"; }

P="$(ping)"
if [ "$P" != "taryl $BUILD" ]; then
  # an older Taryl helper is still running: stop it so this version's code is used
  if [[ "$P" == taryl* ]]; then curl -s -m 2 -X POST -H 'X-Taryl: 1' "${URL}api/quit" >/dev/null; sleep 0.5; fi
  PY=""
  for c in /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do [ -x "$c" ] && { PY="$c"; break; }; done
  if [ -z "$PY" ]; then
    osascript -e 'display alert "Taryl needs Python 3" message "Install it, for example with: brew install python"'
    exit 1
  fi
  mkdir -p "$IMPORTED"
  nohup "$PY" "$R/server.py" --port "$PORT" --web "$R/web" --imported "$IMPORTED" --build-id "$BUILD" \
    >/dev/null 2>&1 </dev/null &
  disown
  for _ in $(seq 50); do [ "$(ping)" = "taryl $BUILD" ] && break; sleep 0.1; done
fi

if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL"   # an app-style window: no tabs or address bar
else
  open "$URL"
fi
SH
chmod +x "$APP/Contents/MacOS/Taryl"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Taryl</string>
  <key>CFBundleDisplayName</key><string>Taryl</string>
  <key>CFBundleIdentifier</key><string>local.taryl</string>
  <key>CFBundleExecutable</key><string>Taryl</string>
  <key>CFBundleIconFile</key><string>Taryl</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST

touch "$APP"   # nudge Finder to pick up the new icon
echo "Built $(pwd)/$APP"
