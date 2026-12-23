#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p build
xcrun swiftc -module-cache-path "${SWIFT_MODULECACHE_PATH:-build/swift-modules}" -parse-as-library \
  -D MENU_TESTS macos/WindowSizeControl.swift macos/ServerStartup.swift macos/DashboardWindow.swift macos/Menu.swift macos/LocalAPI.swift macos/Monitor.swift macos/tests/MonitorTests.swift -o build/MenuTests
python3 macos/tests/fixture.py
xcrun swiftc -module-cache-path "${SWIFT_MODULECACHE_PATH:-build/swift-modules}" -parse-as-library \
  -D MENU_TESTS macos/WindowSizeControl.swift macos/ServerStartup.swift macos/DashboardWindow.swift macos/Menu.swift macos/LocalAPI.swift macos/Monitor.swift macos/tests/WindowTests.swift -o build/WindowTests
python3 macos/tests/window_fixture.py
