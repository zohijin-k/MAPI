#!/bin/sh
# Build a local, ad-hoc signed menu app. Does not launch it or register login items.
set -eu
cd "$(dirname "$0")/.."
port=${MAPI_PORT:-8083}
case "$port" in *[!0-9]*|0*) echo "Invalid MAPI_PORT" >&2; exit 1;; esac
if ! [ "$port" -ge 1 ] || ! [ "$port" -le 65535 ]; then echo "Invalid MAPI_PORT" >&2; exit 1; fi
app="build/MAPI.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources" build/MAPI.iconset
xcrun swift -module-cache-path "${SWIFT_MODULECACHE_PATH:-build/swift-modules}" macos/Icons.swift build/MAPI.iconset
cp macos/Resources/mapi*Template*.png "$resources/"
iconutil -c icns build/MAPI.iconset -o "$resources/MAPI-Wave.icns"
xcrun swiftc -module-cache-path "${SWIFT_MODULECACHE_PATH:-build/swift-modules}" -parse-as-library macos/LocalAPI.swift macos/Monitor.swift macos/WindowSizeControl.swift macos/ServerStartup.swift macos/DashboardWindow.swift macos/Menu.swift -o "$app/Contents/MacOS/MAPI"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>io.github.zohijink.mapi.menu</string>
  <key>CFBundleName</key><string>MAPI</string>
  <key>CFBundleExecutable</key><string>MAPI</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>MAPI-Wave.icns</string>
  <key>CFBundleVersion</key><string>12</string>
  <key>CFBundleShortVersionString</key><string>1.11</string>
  <key>LSUIElement</key><true/>
  <key>MAPIBackupAlert</key><true/>
  <key>MAPIPort</key><string>$port</string>
</dict>
</plist>
PLIST
codesign --force --sign - "$app"
echo "open \"$PWD/$app\""
