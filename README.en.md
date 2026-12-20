# MAPI · Map Your API

[한국어](README.md) · [Contributing](CONTRIBUTING.md) · [Asset inventory](THIRD_PARTY.md)

MAPI monitors a website and its data endpoints separately. A page can return 200 even when its catalog API times out or a field changes type. The local server records status, timing and a limited structural summary. The optional macOS menu app reads saved observations and sends failure and recovery notifications.

## Run locally

Use a POSIX shell, JDK 21, Node.js 24 or 26, npm, OpenSSL and Docker Compose v2. Start Docker first. From this checkout run

```sh
sh scripts/doctor.sh
sh run.sh --build
```

Open [Project management](http://127.0.0.1:8083/#services). Choose **프로젝트 등록** (register), enter a name and category, then select the Local address `http://127.0.0.1:8080`. That port is inside the container. Add the web root and `/api/health` under **관측 대상 추가**. Run **지금 관측** once for each. After success, choose 30 and 15 minutes respectively and turn on **자동 관측**. No API key is needed.

The default schedules request roughly 144 checks per day against a shared limit of 160. Retries and manual calls also count. The server enforces the real limits. Only explicitly approved GET routes can run. Keep the service on loopback. See [Operations](OPERATIONS.md) for recovery and backups.

## Reproduce a failure without a live service

Install Chrome and Python 3. From the repository root run `python3 scripts/check-monitor.py`. Ports 18083 and 18191 must be free. The script starts a disposable PostgreSQL database and a test-only application. It registers a fixture, changes a JSON field, triggers an HTTP 503, compares observations and checks deletion. A second browser scenario simulates failure, retry and recovery without contacting a real project. Screenshots go to `build/browser/v2.1`. The API playground examples in `npm run examples` use a separate fresh demo.

## Optional macOS app

Install Xcode Command Line Tools. Run `sh macos/test.sh` for the failure → manual success → automatic recovery test. Run `sh macos/build.sh` and copy `build/MAPI.app` to your Applications folder before opening it. Allow notifications from the menu and use **테스트 알림 보내기**. The menu polls every 30 seconds. Only the server performs checks. Sleep suspends local monitoring. On return the app can summarize previously recorded events but cannot reconstruct missing observations.

For automatic monitoring after login, start Docker Desktop at login and enable the optional menu app login item. Both containers use `restart: unless-stopped`. To uninstall the menu app, disable its login item, quit it and remove its local bundle. Stop the server with `docker compose -p mapi-v2 stop`. Use `docker compose -p mapi-v2 start` to resume. Keep the original .env and database volume for your history.

## License

MAPI’s original source code is available under the [MIT License](LICENSE). The MAPI logo, icons and screenshots are included in the repository and excluded from this license. Third-party components retain their own licenses. See the [file inventory](THIRD_PARTY.md) and [release notes](RELEASE.md).
