# MAPI · Map Your API

**A local monitor that checks the websites and APIs of your personal projects and tells you in the morning what happened overnight**

[한국어](README.md) · [Contributing](CONTRIBUTING.md) · [Asset inventory](THIRD_PARTY.md)

[![Monitor home: every automatic check is passing now. The last 24 hours had three incidents, one automatic probe repair and a one-hour gap in monitoring.](docs/screenshots/monitor-briefing.png)](docs/screenshots/monitor-briefing.png)

<sub>All screens here use synthetic data. The interface is in Korean.</sub>

A page can return 200 while its data API times out or changes shape. MAPI checks the website and its APIs separately and records each incident from the first failure to recovery. It is a personal project, built with the help of AI coding tools.

## What it does

| Feature | Description |
| --- | --- |
| **Checks** | Requests web pages, health APIs and public JSON on a schedule set per route. |
| **Rechecks** | Checks a new connection error or timeout again after 30 seconds. If the route is back, the failure is recorded as momentary and no alert is sent. If it still fails, MAPI checks again after 2 more minutes and then 5 more. |
| **Likely cause** | Compares the error type and whether other projects failed at the same time to narrow down the cause. Connection failures from just as the Mac fell asleep or woke up are attributed to sleep and not counted as incidents, unless the route also fails while the Mac is awake. |
| **Incident history** | Stores the start, end, likely cause, rechecks and repairs of each incident in the database. Routes that failed for the same likely cause count as one incident. |
| **Briefing** | Summarizes the current state and the incidents, recoveries and monitoring gaps of the last 24 hours. It opens once a day and collapses to one line. When an optional local probe gets an error response from an outside provider, the briefing names it at the top as a provider outage that needs no action from you. |
| **Alerts** | Shows status in the macOS menu bar and notifies you of failures and recoveries. Failures grouped into one incident trigger one alert. |
| **Compare and test** | Compares timing and field changes between two records of a route, and sends saved GET requests on demand. |

Likely causes come from fixed rules. Monitoring data is not sent to an AI model or any outside service.

## Reading the signals

Each request is judged on three things: HTTP status, response time and body.

[![Atlas returned HTTP 503, Beacon failed the body check, Harbor was slow and Orchid passed](docs/screenshots/monitor-live.png)](docs/screenshots/monitor-live.png)

### What each signal means

From top to bottom the lights show **HTTP status**, **response time** and **body**. Green passed, yellow is worth watching, red is a failure that needs you, and an unlit one could not be checked. In the screen above, Atlas has an HTTP error, Beacon a bad body and Harbor a slow response.

| Signal | Label and example | Meaning | What to do |
| :---: | --- | --- | --- |
| <img src="docs/signals/healthy.svg" width="30" height="66" alt="Top green, middle green, bottom green"> | **정상 (healthy)**<br>HTTP 200 · 118 ms · body passed | All three checks passed. | Nothing |
| <img src="docs/signals/slow.svg" width="30" height="66" alt="Top green, middle yellow, bottom green"> | **응답 지연 (slow)**<br>HTTP 200 · 620 ms · body passed | The content is fine but slower than the target. | Wait if it happened once. If 3 of the last 5 were slow, read the server logs for that time. |
| <img src="docs/signals/partial.svg" width="30" height="66" alt="Top green, middle green, bottom yellow"> | **부분 수신 (partial)**<br>HTTP 200 · 210 ms · part of the body | Too large, so only the start was checked. | Open the original page if you need all of it. |
| <img src="docs/signals/http-error.svg" width="30" height="66" alt="Top red, middle green, bottom off"> | **HTTP 오류 (HTTP error)**<br>HTTP 503 · 94 ms · body not checked | The server answered quickly, but with an error code. | Check the address for 404, or server logs and deployment for 5xx. |
| <img src="docs/signals/body-error.svg" width="30" height="66" alt="Top green, middle green, bottom red"> | **본문 오류 · 상태 이상 (bad body, unhealthy)**<br>HTTP 200 · 48 ms · body failed | Returned 200 with the wrong content. The status code alone would miss this. | Look for an empty or error page, and check services it depends on, such as the database. |
| <img src="docs/signals/connection-error.svg" width="30" height="66" alt="Top red, middle off, bottom off"> | **연결 오류 (connection error)**<br>No response | Could not reach the server. | If other services failed too, check your internet connection. Otherwise check that server. |
| <img src="docs/signals/interrupted.svg" width="30" height="66" alt="Top green, middle off, bottom red"> | **연결 오류 (cut off midway)**<br>HTTP 200 · body interrupted | The response started, then the connection dropped. | If it repeats, check that the server finishes sending its responses. |
| <img src="docs/signals/timeout.svg" width="30" height="66" alt="Top off, middle red, bottom off"> | **시간 초과 (timeout)**<br>No complete response in time | The response did not finish within the time limit. | If it repeats, check whether the server is stuck or overloaded. |
| <img src="docs/signals/unknown.svg" width="30" height="66" alt="Top off, middle off, bottom off"> | **미확인 · 일시중지 (unknown, paused)**<br>No recent result | No record yet, an old one, an interrupted check, or a paused route. It does not mean an outage. | Check the last check time and the automatic check setting. |

- **Targets:** 500 ms for web pages and public JSON, and 1,000 ms for health and JSON APIs.
- **Body check:** Web pages must return non-empty HTML and APIs valid JSON. A health API must also report `up`, `ok` or `healthy` as its `status`.
- **자동 재확인 대기** (recheck pending), **맥 절전** (Mac asleep) and **기관 장애** (provider outage) keep a failed light yellow. MAPI is still checking, the Mac cut the check off by going to sleep, or the provider has to fix it, so just wait. The light turns red if the rechecks run out and the route still fails. **재확인 대기** means a manual check passed and the next automatic one has to confirm it.

Select a signal to see its record and advice for that case. A project with several routes shows the one that needs the most attention.

## Checking whether it was only a blip

After a timeout, MAPI checks once more before alerting. No click is needed.

| 1. First failure | 2. After the recheck |
| :---: | :---: |
| [![Harbor timed out and MAPI says it will check again shortly](docs/screenshots/recheck-wait.png)](docs/screenshots/recheck-wait.png) | [![The recheck passed in 174 ms and MAPI reports a brief interruption](docs/screenshots/recheck-ok.png)](docs/screenshots/recheck-ok.png) |

If the recheck also fails, you get an alert. MAPI then checks twice more, after 2 minutes and after another 5, so a recovery in that time closes the incident without waiting for the next scheduled check. Short intervals or a low remaining quota can reduce the number of rechecks. Errors the server returned itself, such as HTTP 503, do not wait for this recheck.

## In the macOS menu bar

The menu app shows status while the browser is closed. Green means everything passed, yellow means a slow or unknown route, a failure MAPI is still rechecking, a check cut off by sleep or a provider outage, and red means a failure that needs you. Open the menu to see what failed. Gray means loading, no connection to the MAPI server, paused or no automatic checks.

[![A green dot when everything passes, and a red dot when Atlas fails and Harbor is slow](docs/screenshots/macos-menu.png)](docs/screenshots/macos-menu.png)

<details>
<summary>Projects, API test and response comparison</summary>

[![Four projects with eight monitored routes](docs/screenshots/projects.png)](docs/screenshots/projects.png)

[![A sample weather API returning 200](docs/screenshots/api-test.png)](docs/screenshots/api-test.png)

[![A comparison that found an added field, a type change and a missing field](docs/screenshots/compare.png)](docs/screenshots/compare.png)

</details>

## Design choices

- **Unknown is never shown as healthy.** Time when the Mac was asleep appears as a gap. If the server stops mid-request, the result stays unknown and the request is not resent right away, because the other side may already have received it.
- **Recoveries are credited honestly.** A retry that succeeds is not a repair. Only an action MAPI took and then verified counts as repaired by MAPI. Everything else is listed as recovered without MAPI, including problems you fixed yourself.
- **Checks stay light.** Only approved public GET routes are called, with daily limits per route and per address. Rechecks run only if enough quota remains for scheduled checks. Each interval allows at most one for a slow response and three for a new connection error or timeout.
- **Automatic repair is narrow.** It covers restarting optional local probes and refreshing their stale results. It is off by default. MAPI does not restart deployed services or databases.

## Verification

Failures were reproduced against a mock server and a disposable PostgreSQL database. The number of requests the mock received is compared with MAPI's own records.

| Scenario | Result |
| --- | --- |
| Server killed right after sending a request | One request received, one charge. The result stays unknown and counts as neither an incident nor a recovery |
| Two servers sharing one database | No duplicate requests and no limit overruns with 10 to 1,000 routes on 1 or 10 addresses |
| First request dropped, then healthy | One recheck across both servers. The next scheduled check did not move |
| Slow health API | A 1,251 ms response was rechecked once after 16 seconds and took 723 ms |

These are local Docker measurements, not production performance. [Method and limits (Korean)](lab/README.md) · [Data](lab/measurements.csv)

```sh
./gradlew build                     # server tests, needs Docker
python3 scripts/check-monitor.py    # browser flows, needs Docker and Chrome
sh macos/test.sh                    # menu app, needs macOS
python3 scripts/test_backup.py      # daily backup
```

## Run locally

You need JDK 21, Node.js 24 or 26, npm, OpenSSL and Docker Compose v2. Start Docker first.

```sh
git clone https://github.com/zohijin-k/MAPI.git
cd MAPI
sh run.sh --build
```

1. Open [http://127.0.0.1:8083](http://127.0.0.1:8083/) and register an address under **프로젝트 관리** (projects).
2. Add a route with **관측 대상 추가** and run **지금 관측** (check now) once.
3. Choose an interval and turn on **자동 관측** (automatic checks).

A new installation can only check MAPI itself, at `http://127.0.0.1:8080` inside the container. To allow other services, add them to `monitor.local` using [monitor.example](monitor.example) as a guide, then run `sh run.sh` again. Keep the generated `.env`: it holds the database password.

Stop with `docker compose -p mapi-v2 stop` and resume with `docker compose -p mapi-v2 start`. To explore with sample data instead, run `./gradlew demo` and open port 18083.

The optional macOS menu app reads saved results from the local server. Build it with `sh macos/build.sh`. See the [app guide (Korean)](macos/README.md).

### Daily backup (macOS)

Monitoring history cannot be recreated, so turn on the automatic backup. Run this once to save the database to `~/mapi-backups` every day and keep the latest 30 copies.

```sh
sh scripts/backup.sh install
```

You get a macOS notification if no backup has succeeded for more than two days. See [status and restore steps (Korean)](OPERATIONS.md#백업과-복원-연습).

### Upgrading

The current version is [v2.2.0](RELEASE.md), with menu app 1.10. Upgrading from v2.1.0 adds automatic rechecks, incident history, the morning briefing and daily database backups. Up to three rechecks, leaving sleep-related failures out of the incidents and grouping failures with the same likely cause were added to `main` after v2.2.0.

1. [Back up the database (Korean)](OPERATIONS.md#백업과-복원-연습).
2. Pull the new code in the original install folder and run `sh run.sh --build`. The server updates the database structure at startup and builds past incidents from existing records.
3. If you use the menu app, [rebuild and replace it (Korean)](macos/README.md). An older app may alert on errors that are still being rechecked.

To go back, restore the database backup together with the older server.

## Limits

- Checks stop while the Mac is asleep or Docker is off. Running on an always-on server has not been tested yet.
- Automatic backups stay on the same Mac. Copy them elsewhere to survive a lost or broken Mac.
- Causes are estimates. MAPI does not read your server logs or metrics.
- Routes that need sign-in and multi-step user flows are not checked.

## License

MAPI's original source code is available under the [MIT License](LICENSE). The logo, icons and screenshots are excluded. Third-party components keep their own licenses. See the [file inventory](THIRD_PARTY.md) and [v2.2.0 release notes (Korean)](RELEASE.md).
