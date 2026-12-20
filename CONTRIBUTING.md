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
