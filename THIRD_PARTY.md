# Source and asset inventory

The [MIT License](LICENSE) covers the original MAPI source code. The license does not grant permission to reuse the logo, icons or screenshots. Third-party materials retain their own terms.

| Files | Scope and origin |
| --- | --- |
| Original application code, tests, build and maintenance scripts | MIT, including the Java server, React client and Swift menu app. |
| `frontend/src/{mark,wordmark,favicon}.svg`, `macos/Resources/*.png` and derived app icons | Excluded from MIT. The maintainer supplied the M waveform created with Claude. The macOS tile uses the web mark. |
| `frontend/src/{chevron,selected}.svg`, `docs/screenshots/` | Icons and screenshots are excluded from MIT. The screenshots show synthetic examples. |
| `docs/architecture.svg`, `docs/signals/` | Project documentation, outside the source code license. |
| `gradlew`, `gradlew.bat`, `gradle/wrapper/` | [Gradle](https://github.com/gradle/gradle/blob/master/LICENSE). Keep the original notices. |
| Frontend dependencies | Exact packages and license metadata in [package-lock.json](frontend/package-lock.json). Check installed LICENSE and NOTICE files, including React and React DOM, before bundling. |
| JVM dependencies | Check `./gradlew dependencies --configuration runtimeClasspath` and the licenses and notices in the actual packaged JARs. |
| Container images | See [Dockerfile](Dockerfile) and [compose.yaml](compose.yaml). Review upstream terms before distributing images. |

Do not include local secrets, database exports, personal screenshots or locally signed application bundles in releases.
