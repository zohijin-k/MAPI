# Contributing to MAPI

Start with the [English guide](README.en.md) or [국문 설치 안내](QUICKSTART.md). Report a reproducible problem using synthetic data. For a larger change, describe the user impact and scope in an issue before implementation. Check the [source inventory](THIRD_PARTY.md) before proposing assets.

## Verify a change

| Area | Run from the repository root | Expected result |
| --- | --- | --- |
| Server | `./gradlew build --no-daemon` | Frontend build and JVM tests using Testcontainers pass. |
| Monitor | `python3 scripts/check-monitor.py` | A temporary demo and Chrome verify registration, comparisons, schedule estimates, outage recovery and mobile layout. |
| macOS | `sh macos/test.sh && sh macos/build.sh` | Synthetic incidents and bundle build pass. No desktop notifications are sent. |
| API workspace | `./gradlew demo` then `cd frontend && npm run examples && npm run test:flows` in a second terminal | A new, empty demo supports all API workflows. Stop the first terminal with Ctrl+C. |

Use Docker and the tools listed in the quick start. Do not use your daily instance for tests. The monitor runner reserves loopback ports 18083 and 18191. Override the first with MAPI_DEMO_PORT. The optional `--live` capture in operations.e2e.mjs is specific to the maintainer's machine. It is excluded from normal tests.

## Starter tasks

- Add a keyboard regression case in `frontend/overview.e2e.mjs` for a project disappearing during filter selection. Verify the reset and retained detail link with the monitor command.
- Add a partial-response fixture to `macos/tests/MonitorTests.swift` during a pending recovery. Verify no false recovery with the macOS command.
- Clarify an ambiguous registration error in `frontend/src/Operations.tsx`. Verify that a rejected route still sends no request with the server tests.

Keep changes focused. Include a failing example, the fix and the relevant test results. For UI changes attach only synthetic screenshots with light and dark themes. Reviewers should check existing URLs, automatic request limits, keyboard access and the absence of sensitive data. Do not submit local configurations, DB dumps or compiled apps.

For security or privacy issues follow [SECURITY.md](SECURITY.md).

## Monitor concurrency and load

Run `./gradlew monitorLoad` with Docker running. Look for `MONITOR_LOAD` in the output.
The task always reruns. It uses the test fixture’s loopback HTTP server, a random local port
and disposable PostgreSQL 17. It does not use a running MAPI installation or its route files.

* Three bursts of 32 concurrent POSTs target one endpoint. Each burst must produce exactly one
  successful check, one upstream hit and one charge to each budget. The remaining requests
  must return 409 or, after the last ticket is claimed, 429. The fixture advances the duplicate
  cooldown between bursts. A final request must return 429 without contacting the upstream.
* History reads use 50,000 synthetic observations. Each group of 1, 8 or 32 clients requests
  the first page of 20 records with a total count, 320 requests per group. All must return 200.
  Each client waits for the full response before sending its next request.

Compare GET p50/p95/p99 and requests per second on the same machine. POST timing includes
rejected requests and does not measure upstream capacity. The regular build runs the budget
checks with eight clients and no timing threshold.

`./gradlew measureLocal` measures history reads with a single sequential client. It seeds 50,000
synthetic observations across ten routes, then reports p50 and p95 for the first and last pages of
20 records, including the total count. Each page gets ten warmup requests and 50 measured ones over
loopback. A local run on 20 December 2026 gave 9.4 ms and 10.1 ms for the first page, 29.4 ms and
31.6 ms for the last page, which skips 49,980 rows.
