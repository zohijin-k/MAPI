# MAPI · Map Your API

**A local monitor that checks the websites and APIs of your personal projects and tells you in the morning what happened overnight**

[한국어](README.md) · [Contributing](CONTRIBUTING.md) · [Asset inventory](THIRD_PARTY.md)

[![Monitor home: every automatic check is passing now. The last 24 hours had five incidents, one automatic probe repair and a one-hour gap in monitoring.](docs/screenshots/monitor-briefing.png)](docs/screenshots/monitor-briefing.png)

<sub>All screens here use synthetic data. The interface is in Korean.</sub>

A page can return 200 while its data API times out or changes shape. MAPI checks the website and its APIs separately and records each incident from the first failure to recovery. It is a personal project, built with the help of AI coding tools.

## What it does

| Feature | Description |
| --- | --- |
| **Checks** | Requests web pages, health APIs and public JSON on a schedule set per route. |
| **Rechecks** | Checks a new connection error or timeout once more after 30 seconds. If the route is back, the failure is recorded as momentary and no alert is sent. |
| **Likely cause** | Compares the error type and whether other projects failed at the same time to narrow down the cause. |
| **Incident history** | Stores the start, end, likely cause, rechecks and repairs of each incident in the database. |
| **Briefing** | Summarizes the current state and the incidents, recoveries and monitoring gaps of the last 24 hours. It opens once a day and collapses to one line. |
| **Alerts** | Shows status in the macOS menu bar and notifies you of failures and recoveries. |
| **Compare and test** | Compares timing and field changes between two records of a route, and sends saved GET requests on demand. |

Likely causes come from fixed rules. Monitoring data is not sent to an AI model or any outside service.

## Reading the signals

Each request is judged on three things: HTTP status, response time and body.

[![Atlas returned HTTP 503, Beacon failed the body check, Harbor was slow and Orchid passed](docs/screenshots/monitor-live.png)](docs/screenshots/monitor-live.png)

| Example | What happened |
| --- | --- |
| **Atlas** | Answered in 94 ms, but with HTTP 503. The body was not checked, so that light is gray. |
| **Beacon** | Returned HTTP 200 with a body that is not valid HTML. The status code alone would miss this. |
| **Harbor** | Passed, but took 620 ms against a 500 ms target for web pages. |

### What each light means

The three lights split one request from top to bottom.

| Light | 🟢 Green | 🟡 Yellow | 🔴 Red | ⚪ Gray |
| --- | --- | --- | --- | --- |
| **Top · HTTP status**<br>Did the server accept it? | A 2xx response | Not used | An error such as 404 or 503, or no connection | Timed out before a status code arrived |
| **Middle · Response time**<br>Was it fast enough? | Within the target | Answered, but slower than the target | Did not finish within the time limit | Connection lost, so not measured |
| **Bottom · Body**<br>Was the content right? | Expected format and status value | Too large, so only part was checked | Wrong format, bad status value, or cut off midway | Not checked because an earlier step failed |

- Targets are 500 ms for web pages and public JSON, and 1,000 ms for health and JSON APIs.
- Web pages must return non-empty HTML and APIs valid JSON. A health API must also report `up`, `ok` or `healthy` as its `status`.
- **Three gray lights** mean there is no record yet, the last one is old, a check was interrupted, or the route is paused. They do not mean an outage.

### What to do

| Label on the card | Meaning | What to do |
| --- | --- | --- |
| **정상** · **재확인 정상** (healthy, healthy after recheck) | All three checks passed | Nothing |
| **자동 재확인 대기** (recheck pending) | Slow or cut off, and MAPI will check again shortly | Wait |
| **응답 지연** · **지연 지속** (slow, still slow) | Correct response, slower than the target | If 3 of the last 5 were slow, read the server logs for that time |
| **부분 수신** (partial) | Too large, so only the start was checked | Open the original page if you need all of it |
| **재확인 대기** (awaiting automatic check) | A manual check passed. The next automatic one has to confirm it | Wait |
| **HTTP 오류** (HTTP error) | The server returned an error code | Check the address for 404, or server logs and deployment for 5xx |
| **연결 오류** · **시간 초과** (connection error, timeout) | Could not reach the server, or it never finished | If other services failed too, check your internet connection. Otherwise check that server |
| **본문 오류** · **상태 이상** (bad body, unhealthy) | Returned 200 with the wrong content | Look for an empty or error page, and check services it depends on, such as the database |
| **미확인** · **일시중지** (unknown, paused) | The current state is not known | Check the last check time and the automatic check setting |

Select a signal to see its record and advice for that case. A project with several routes shows the one that needs the most attention.

## Checking whether it was only a blip

After a timeout, MAPI checks once more before alerting. No click is needed.

| 1. First failure | 2. After the recheck |
| :---: | :---: |
| [![Harbor timed out and MAPI says it will check again shortly](docs/screenshots/recheck-wait.png)](docs/screenshots/recheck-wait.png) | [![The recheck passed in 174 ms and MAPI reports a brief interruption](docs/screenshots/recheck-ok.png)](docs/screenshots/recheck-ok.png) |

If the recheck also fails, you get an alert. Errors the server returned itself, such as HTTP 503, do not wait for this recheck.

## In the macOS menu bar

The menu app shows status while the browser is closed. Green means everything passed, yellow means something needs a look, such as a slow or unknown route, and red means a failure. The number beside the red dot counts failed routes. Gray means loading, paused or no automatic checks.

[![A green dot when everything passes, and a red dot with the number 1 when Atlas fails and Harbor is slow](docs/screenshots/macos-menu.png)](docs/screenshots/macos-menu.png)

<details>
<summary>Projects, API test and response comparison</summary>

[![Four projects with eight monitored routes](docs/screenshots/projects.png)](docs/screenshots/projects.png)

[![A sample weather API returning 200](docs/screenshots/api-test.png)](docs/screenshots/api-test.png)

[![A comparison that found an added field, a type change and a missing field](docs/screenshots/compare.png)](docs/screenshots/compare.png)

</details>

## Design choices

- **Unknown is never shown as healthy.** Time when the Mac was asleep appears as a gap. If the server stops mid-request, the result stays unknown and the request is not resent right away, because the other side may already have received it.
- **Recoveries are credited honestly.** A retry that succeeds is not a repair. Only an action MAPI took and then verified counts as repaired by MAPI. Everything else is listed as recovered without MAPI, including problems you fixed yourself.
- **Checks stay light.** Only approved public GET routes are called, with daily limits per route and per address. A recheck runs at most once per interval, and only if enough quota remains for scheduled checks.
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

### Upgrading

`main` adds automatic rechecks, incident history and the morning briefing on top of [v2.1.0](RELEASE.md). The server still reports 2.1.0 and the menu app reports 1.10.

1. [Back up the database (Korean)](OPERATIONS.md#백업과-복원-연습).
2. Pull the new code in the original install folder and run `sh run.sh --build`. The server updates the database structure at startup and builds past incidents from existing records.
3. If you use the menu app, [rebuild and replace it (Korean)](macos/README.md). An older app may alert on errors that are still being rechecked.

To go back, restore the database backup together with the older server.

## Limits

- Checks stop while the Mac is asleep or Docker is off. Running on an always-on server has not been tested yet.
- Causes are estimates. MAPI does not read your server logs or metrics.
- Routes that need sign-in and multi-step user flows are not checked.

## License

MAPI's original source code is available under the [MIT License](LICENSE). The logo, icons and screenshots are excluded. Third-party components keep their own licenses. See the [file inventory](THIRD_PARTY.md) and [v2.1.0 release notes](RELEASE.md).
