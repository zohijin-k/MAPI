#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p build
xcrun swiftc -module-cache-path "${SWIFT_MODULECACHE_PATH:-build/swift-modules}" -parse-as-library \
  -D MENU_TESTS macos/Menu.swift macos/LocalAPI.swift macos/Monitor.swift macos/tests/MonitorTests.swift -o build/MenuTests
python3 macos/tests/fixture.py
