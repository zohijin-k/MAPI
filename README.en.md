# MAPI · Map Your API

[한국어](README.md) · [Contributing](CONTRIBUTING.md) · [Asset inventory](THIRD_PARTY.md)

MAPI monitors a website and its data endpoints separately. A page can return 200 even when its catalog API times out or a field changes type. The local server records status, timing and a limited structural summary. The optional macOS menu app reads saved observations and sends failure and recovery notifications.

## Reading the monitor

The dashboard starts in dark mode. Use the top-right **화면 모드** button to choose dark, light or system appearance. Your choice persists in the current app or browser. When automatic monitoring is enabled, **수동 점검** lists manual paths separately.

Each tab shows one representative route per project. Read each signal from top to bottom for the HTTP status, elapsed time in milliseconds and response body check. Green means passed, yellow means slow or partially received, red means failed and gray means no verdict.

[![Six example websites with an HTTP error, invalid HTML and a slow response](docs/screenshots/monitor-live.png)](docs/screenshots/monitor-live.png)

In this simulated example, Atlas returned HTTP 503 in 94 ms, so the body check was skipped. Beacon returned HTTP 200 but failed HTML validation. Harbor passed both checks but took 620 ms, above the 500 ms web target.

### What to do next

Open **신호등 안내** for the [signal guide](docs/screenshots/signal-guide.png). MAPI can recheck slow scheduled website, public JSON, health and JSON API responses once on the next eligible tick, typically after 15 seconds. A missed recheck can still run in the same cycle if the next scheduled check is more than a minute away. It reserves capacity for regular checks first. No click is needed. The detail view shows both response times. If at least three of the last five requests were slow, inspect server logs for that period. A gray light can mean the last result expired or the check was skipped. Select a red light to see which check failed and what to do next.

### Recheck a data source

These simulated screens show an optional local integration. Opening the dialog does not contact a provider. When you select one or more failed routes, MAPI verifies each failure is still current. The companion refreshes data only when due. MAPI then checks health separately without moving the next scheduled check.

| Select one or all eligible failures | Inspect each outcome |
| :---: | :---: |
| [![Three eligible routes in the local monitor](docs/screenshots/source-check.png)](docs/screenshots/source-check.png) | [![One successful health check, one rate limit and one changed observation](docs/screenshots/source-results.png)](docs/screenshots/source-results.png) |

The provider companion is separate and disabled by default. The [local integration contract](docs/API_SPEC.md#로컬-기관-점검기-연결) describes how to connect it. The browser test below reproduces the workflow without provider credentials.

## Compare two records

In **관측 기록**, choose **기록 비교** and select two observations of the same route. In **테스트 기록**, the checkboxes are always visible and both requests must belong to the same API.

To measure history reads, run `./gradlew measureLocal` with Docker running. The task seeds 50,000 synthetic observations across ten routes in a temporary PostgreSQL database. It reports p50 and p95 for the first and last pages of 20 records, including the total count. Each page gets ten warmup requests followed by 50 sequential requests over loopback.

## Run locally

Use a POSIX shell, JDK 21, Node.js 24 or 26, npm, OpenSSL and Docker Compose v2. Start Docker first. From this checkout run

```sh
sh scripts/doctor.sh
sh run.sh --build
```

Open [Project management](http://127.0.0.1:8083/#services). Choose **프로젝트 등록** (register), enter a name and category, then select the Local address `http://127.0.0.1:8080`. That port is inside the container. Add the web root and `/api/health` under **관측 대상 추가**. Run **지금 관측** once for each. After success, choose 30 and 15 minutes respectively and turn on **자동 관측**. No API key is needed.

The default schedules request roughly 144 checks per day against a shared limit of 160. Retries and manual calls also count. The server enforces the real limits. Only explicitly approved GET routes can run. Keep the service on loopback. See [Operations](OPERATIONS.md) for recovery and backups.

## Reproduce a failure without a live service

Install Chrome and Python 3. From the repository root run `python3 scripts/check-monitor.py`. Ports 18083 and 18191 must be free. The script starts a disposable PostgreSQL database and a test-only application. It registers a fixture, changes a JSON field, triggers an HTTP 503, compares observations and checks deletion. A second browser scenario simulates failure, retry and recovery without contacting a real project. See `build/browser/guidance/recovery.png` and `results.png` for the simulated recheck. The API playground examples in `npm run examples` use a separate fresh demo.

## Optional macOS app

The server runs scheduled checks while the browser is closed. A red dot with **1** means one route failed. The monitor’s **신호등 안내** button explains the three lights, the current response time target and what to do about a warning. Choose a route or a notification to open its observation record.

| Menu bar and recent results | Status icons and example notifications |
| :---: | :---: |
| [![Atlas failed with HTTP 503 and Harbor exceeded its latency target](docs/screenshots/macos-menu.png)](docs/screenshots/macos-menu.png) | [![Green for healthy, yellow for attention and red for failure. Atlas recovers with an 87 ms response after 15 minutes.](docs/screenshots/macos-alerts.png)](docs/screenshots/macos-alerts.png) |

The menu and icons were captured with synthetic data. The notification examples use text generated by the app. One incident triggers one alert. A manual success leaves recovery pending until the next successful automatic check, which sends a silent notification. The example uses a 15-minute check interval.

Install Xcode Command Line Tools. Run `sh macos/test.sh` for the failure → manual success → automatic recovery test. Run `sh macos/build.sh` and copy `build/MAPI.app` to your Applications folder before opening it. Allow notifications from the menu and use **테스트 알림 보내기**. The menu polls every 30 seconds. Only the server performs checks. Sleep suspends local monitoring. On return the app can summarize previously recorded events but cannot reconstruct missing observations.

For automatic monitoring after login, start Docker Desktop at login and enable the optional menu app login item. Both containers use `restart: unless-stopped`. To uninstall the menu app, disable its login item, quit it and remove its local bundle. Stop the server with `docker compose -p mapi-v2 stop`. Use `docker compose -p mapi-v2 start` to resume. Keep the original .env and database volume for your history.

## License

MAPI’s original source code is available under the [MIT License](LICENSE). The MAPI logo, icons and screenshots are included in the repository and excluded from this license. Third-party components retain their own licenses. See the [file inventory](THIRD_PARTY.md) and [release notes](RELEASE.md).
