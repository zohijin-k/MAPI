# MAPI

**여러 개인 프로젝트의 웹과 API를 대신 점검하고, 밤사이 무슨 일이 있었는지 아침에 알려 주는 로컬 모니터링 도구**

[English](README.en.md) · [첫 설치](QUICKSTART.md) · [맥 앱](macos/README.md) · [운영과 복구](OPERATIONS.md) · [기여 방법](CONTRIBUTING.md)

[![지금 모든 자동 점검이 정상이고, 지난 24시간의 장애 3건과 점검기 자동 복구 1건, 점검 공백 1시간을 요약한 모니터 첫 화면](docs/screenshots/monitor-briefing.png)](docs/screenshots/monitor-briefing.png)

<sub>이 문서의 화면은 모두 예시 데이터로 실행한 것입니다.</sub>

웹페이지가 열려도 데이터를 불러오는 API가 느리거나 응답 형식이 달라지면 화면이 비어 보일 수 있습니다. MAPI(Map Your API)는 웹과 API를 따로 점검하고, 장애의 시작부터 복구까지를 기록하려고 만든 개인 프로젝트입니다. AI 코딩 도구를 활용했습니다.

## 하는 일

| 기능 | 설명 |
| --- | --- |
| **점검** | 웹페이지, 상태 API, 공개 JSON을 경로마다 정한 주기로 확인합니다. |
| **재확인** | 새로 생긴 연결 오류와 시간 초과는 30초 뒤 다시 확인합니다. 정상으로 돌아왔다면 "다시 확인하니 정상"으로 기록하고 알리지 않습니다. 계속 실패하면 2분, 5분 간격으로 두 번 더 확인합니다. |
| **원인 추정** | 여러 프로젝트가 동시에 끊겼는지, 한 곳만 실패했는지, 어떤 오류인지를 비교해 원인을 좁힙니다. 맥이 잠들거나 깨어나던 때의 연결 실패는 절전 때문으로 보고 장애로 세지 않습니다. 맥이 깨어 있을 때도 실패하면 장애로 기록합니다. |
| **장애 기록** | 시작과 종료, 추정 원인, 재확인과 복구 조치를 장애 한 건으로 묶어 DB에 남깁니다. 같은 원인으로 추정한 장애는 여러 경로에서 나도 한 건으로 셉니다. |
| **브리핑** | 현재 상태와 지난 24시간의 장애·복구·점검 공백을 첫 화면에 요약합니다. 하루에 한 번 펼쳐지고, 접으면 한 줄만 남습니다. 따로 연결한 로컬 점검기가 기관의 오류 응답을 확인하면 기관 장애로 구분해, 직접 조치할 일이 아니라는 것을 맨 위에 알려줍니다. |
| **알림** | 맥 메뉴 막대에 상태를 표시하고 장애와 복구를 알립니다. 같은 원인으로 묶인 장애는 한 번만 알립니다. |
| **비교와 테스트** | 같은 경로의 두 기록에서 응답 시간과 필드 변화를 비교하고, 저장한 GET 요청을 직접 보내 봅니다. |

원인 추정은 정해진 규칙으로만 하며, 관측 데이터를 AI 모델이나 외부 서비스로 보내지 않습니다.

## 신호등 읽기

웹페이지가 열려도 서비스가 정상이라는 뜻은 아닙니다. 그래서 요청 한 번을 HTTP 상태, 응답 시간, 본문으로 나눠 판정합니다.

[![Atlas는 HTTP 503, Beacon은 본문 오류, Harbor는 응답 지연, Orchid는 정상인 신호등 화면](docs/screenshots/monitor-live.png)](docs/screenshots/monitor-live.png)

### 신호등 모양별 뜻

위부터 **HTTP 상태**, **응답 시간**, **본문** 순서입니다. 초록은 통과, 노랑은 주의, 빨강은 직접 확인이 필요한 실패이고, 꺼진 칸은 검사하지 못했다는 뜻입니다. 위 화면에서 Atlas는 HTTP 오류, Beacon은 본문 오류, Harbor는 응답 지연입니다.

| 모양 | 표시와 예시 | 뜻 | 할 일 |
| :---: | --- | --- | --- |
| <img src="docs/signals/healthy.svg" width="30" height="66" alt="위 초록, 가운데 초록, 아래 초록"> | **정상**<br>HTTP 200 · 118 ms · 본문 통과 | 세 검사를 모두 통과했습니다. | 없음 |
| <img src="docs/signals/slow.svg" width="30" height="66" alt="위 초록, 가운데 노랑, 아래 초록"> | **응답 지연**<br>HTTP 200 · 620 ms · 본문 통과 | 내용은 정상이지만 목표 시간보다 느립니다. | 한 번이면 기다립니다. 최근 5회 중 3회 이상이면 그 시간대 서버 로그를 확인합니다. |
| <img src="docs/signals/partial.svg" width="30" height="66" alt="위 초록, 가운데 초록, 아래 노랑"> | **부분 수신**<br>HTTP 200 · 210 ms · 본문 일부 | 내용이 커서 앞부분만 확인했습니다. | 전체가 필요하면 원본 페이지를 확인합니다. |
| <img src="docs/signals/http-error.svg" width="30" height="66" alt="위 빨강, 가운데 초록, 아래 꺼짐"> | **HTTP 오류**<br>HTTP 503 · 94 ms · 본문 검사 생략 | 서버가 빠르게 답했지만 오류 코드를 돌려줬습니다. | 404는 주소를, 500번대는 서버 로그와 배포 상태를 확인합니다. |
| <img src="docs/signals/body-error.svg" width="30" height="66" alt="위 초록, 가운데 초록, 아래 빨강"> | **본문 오류 · 상태 이상**<br>HTTP 200 · 48 ms · 본문 검사 실패 | 200으로 답했지만 내용이 잘못됐습니다. 상태 코드만 보면 놓치는 장애입니다. | 빈 화면이나 오류 페이지를 보냈는지, DB 같은 연결 서비스가 정상인지 확인합니다. |
| <img src="docs/signals/connection-error.svg" width="30" height="66" alt="위 빨강, 가운데 꺼짐, 아래 꺼짐"> | **연결 오류**<br>응답 없음 | 서버에 닿지 못했습니다. | 다른 서비스도 실패했으면 인터넷 연결을, 한 곳뿐이면 그 서버를 확인합니다. |
| <img src="docs/signals/interrupted.svg" width="30" height="66" alt="위 초록, 가운데 꺼짐, 아래 빨강"> | **연결 오류 · 받다가 끊김**<br>HTTP 200 · 본문 중단 | 응답이 시작됐지만 내용을 받는 도중 끊겼습니다. | 반복되면 서버가 응답을 끝까지 보내는지 확인합니다. |
| <img src="docs/signals/timeout.svg" width="30" height="66" alt="위 꺼짐, 가운데 빨강, 아래 꺼짐"> | **시간 초과**<br>제한 시간 안에 응답 없음 | 기다렸지만 응답이 끝나지 않았습니다. | 반복되면 서버가 멈췄거나 처리가 밀렸는지 확인합니다. |
| <img src="docs/signals/unknown.svg" width="30" height="66" alt="위 꺼짐, 가운데 꺼짐, 아래 꺼짐"> | **미확인 · 일시중지**<br>최근 결과 없음 | 기록이 없거나 오래됐거나, 점검이 중단됐거나, 일시중지했습니다. 장애라는 뜻은 아닙니다. | 마지막 점검 시각과 자동 관측 설정을 확인합니다. |

- **목표 시간:** 웹페이지와 공개 JSON은 500 ms, 상태 API와 JSON API는 1,000 ms입니다.
- **본문 검사:** 웹은 비어 있지 않은 HTML인지, API는 올바른 JSON인지 봅니다. 상태 API는 `status` 값이 `up`, `ok`, `healthy` 중 하나인지도 확인합니다.
- **자동 재확인 대기**, **맥 절전**, **기관 장애**라고 보이면 실패한 칸도 노란색입니다. MAPI가 다시 확인하는 중이거나, 맥이 잠들면서 점검이 끊겼거나, 기관이 복구해야 하는 문제이니 기다리면 됩니다. 재확인이 끝나도 실패면 빨간색으로 바뀝니다. **재확인 대기**는 직접 확인했을 때 성공했고 다음 자동 점검의 성공을 기다리는 상태입니다.

신호등을 누르면 해당 기록과 그 상황에 맞는 조치 안내가 나옵니다. 경로가 여러 개인 프로젝트는 가장 주의가 필요한 경로를 대표로 보여 줍니다. [앱 안의 신호등 안내](docs/screenshots/signal-guide.png) · [자세한 판정 기준](docs/MONITORING_POLICY.md#모니터-신호등)

## 잠깐 끊긴 것인지 확인하기

시간 초과가 나면 바로 알리지 않고 한 번 더 확인합니다. 직접 누를 필요는 없습니다.

| ① 첫 실패 | ② 재확인 뒤 |
| :---: | :---: |
| [![Harbor의 시간 초과 뒤 MAPI가 곧 다시 확인할 예정이라고 안내하는 화면](docs/screenshots/recheck-wait.png)](docs/screenshots/recheck-wait.png) | [![재확인에서 174 ms로 정상 응답해 잠깐 끊겼다가 돌아왔다고 안내하는 화면](docs/screenshots/recheck-ok.png)](docs/screenshots/recheck-ok.png) |

다시 확인해도 실패하면 그때 장애로 알립니다. 그 뒤에도 2분, 5분 간격으로 두 번 더 확인하므로, 그사이 정상으로 돌아오면 다음 정기 점검을 기다리지 않고 장애가 끝납니다. 점검 주기가 짧거나 하루 한도가 부족하면 재확인 횟수가 줄어듭니다. HTTP 503처럼 서버가 직접 돌려준 오류는 이 재확인을 기다리지 않습니다.

## 맥 메뉴에서 보기

브라우저를 닫아도 메뉴 막대에서 상태를 볼 수 있습니다. 초록 점은 모두 정상, 노란 점은 지연이나 미확인, MAPI가 다시 확인 중인 실패, 맥 절전으로 끊긴 점검, 기관 장애입니다. 빨간 점은 직접 확인이 필요한 실패입니다. 몇 곳이 실패했는지는 메뉴를 열면 보입니다. 회색 점은 불러오는 중이거나, MAPI 서버에 연결하지 못했거나, 일시중지했거나, 자동 관측 경로가 없을 때 보입니다.

[![모두 정상일 때는 초록 점, Atlas 실패와 Harbor 지연이 있을 때는 빨간 점을 표시하는 맥 메뉴](docs/screenshots/macos-menu.png)](docs/screenshots/macos-menu.png)

<details>
<summary>프로젝트 관리, API 테스트, 응답 비교 화면</summary>

**프로젝트 관리** · 프로젝트마다 점검할 경로와 자동 관측을 설정합니다.

[![프로젝트 4개와 관측 대상 8개를 보여 주는 관리 화면](docs/screenshots/projects.png)](docs/screenshots/projects.png)

**API 테스트** · 저장한 GET 요청을 보내고 응답을 확인합니다. 응답 원문은 저장하지 않습니다.

[![기상 관측 예시 API에 요청해 200 응답을 받은 화면](docs/screenshots/api-test.png)](docs/screenshots/api-test.png)

**응답 비교** · 상태 코드가 같아도 필드가 추가되거나 타입이 바뀐 것을 찾아냅니다.

[![두 응답에서 습도 필드 추가, 기온 타입 변경, 풍속 필드 누락을 찾은 화면](docs/screenshots/compare.png)](docs/screenshots/compare.png)

</details>

## 설계에서 지킨 것

**모르는 것을 정상이라고 하지 않습니다.**
맥이 잠든 동안에는 점검할 수 없습니다. 이 시간을 정상으로 채우지 않고 점검 공백으로 따로 표시합니다. 점검 도중 서버가 꺼지면 상대 서버가 요청을 받았는지 알 수 없으므로 결과를 미확인으로 남기고 곧바로 다시 보내지 않습니다.

**복구 실적을 부풀리지 않습니다.**
다시 요청했더니 성공한 것은 복구가 아닙니다. MAPI가 실제로 조치하고 검증까지 통과한 경우만 "MAPI가 복구"로 세고, 나머지는 "스스로 정상화"로 구분합니다. 직접 고친 경우도 여기에 들어갑니다.

**점검이 서비스에 부담을 주지 않게 합니다.**
미리 허용한 공개 GET 경로만 호출하고, 경로와 주소마다 하루 한도를 둡니다. 재확인은 정기 점검에 쓸 횟수를 남길 수 있을 때만 합니다. 한 주기에 응답 지연은 한 번, 새 연결 오류와 시간 초과는 세 번을 넘지 않습니다.

**자동 조치의 범위를 좁게 잡습니다.**
자동 복구는 따로 연결한 로컬 점검기의 재시작과 오래된 상태 갱신에만 적용됩니다. 기본 설치에서는 꺼져 있습니다. 배포한 서비스나 DB는 다시 시작하지 않습니다.

## 구조

```mermaid
flowchart LR
  S["스케줄러<br/>15초마다 확인"] --> O["점검 실행"]
  U["웹 화면"] -->|지금 관측| O
  O --> G["허용 경로와<br/>호출 한도 확인"]
  G --> H["HTTP GET"]
  H --> J["상태 · 시간 · 본문 판정"]
  J --> T[("PostgreSQL<br/>점검 결과 + 장애 기록")]
  T --> B["브리핑 · 보고서"]
  T --> M["맥 메뉴 앱"]
  T -->|순간 오류인지 재확인| S
```

- 예약, 한도 차감, 실행 번호 발급을 한 트랜잭션으로 처리합니다. 요청을 기다리는 동안에는 DB 잠금을 잡지 않습니다.
- 점검 결과와 장애 기록도 한 트랜잭션으로 저장합니다. 권한이 만료된 실행의 늦은 응답은 반영하지 않습니다.

**기술 스택** · Java 21 · Spring Boot 4.2 · PostgreSQL 17 · Flyway · React 19 · TypeScript · Vite · Swift(AppKit) · Docker Compose

| 살펴볼 내용 | 코드 |
| --- | --- |
| 예약, 재확인, 요청 판정 | [Observer.java](src/main/java/io/github/zohijink/mapi/monitor/Observer.java) |
| 결과 저장과 만료 처리 | [Observations.java](src/main/java/io/github/zohijink/mapi/monitor/Observations.java) |
| 장애 묶기와 원인 추정 | [Incidents.java](src/main/java/io/github/zohijink/mapi/monitor/Incidents.java) |
| 24시간 요약 | [Briefing.java](src/main/java/io/github/zohijink/mapi/monitor/Briefing.java) · [Briefing.tsx](frontend/src/monitor/Briefing.tsx) |
| 조치 안내 | [guidance.ts](frontend/src/monitor/guidance.ts) |
| 맥 알림 판단 | [Monitor.swift](macos/Monitor.swift) |

## 검증

실제 서비스 대신 모의 서버와 임시 PostgreSQL로 장애를 재현했습니다. 모의 서버가 받은 요청 수를 MAPI의 기록과 대조합니다.

| 재현한 상황 | 확인한 결과 |
| --- | --- |
| 요청을 보낸 직후 서버 강제 종료 | 수신 1회, 한도 차감 1회. 결과는 미확인으로 남고 장애나 복구로 세지 않음 |
| 서버 두 대가 같은 DB로 동시에 점검 | 경로 10~1,000개, 주소 1·10개 조건 모두 중복 전송과 한도 초과 0건 |
| 첫 요청에서 연결이 끊긴 뒤 정상화 | 서버 두 대를 합쳐 재확인 1회, 다음 예약 시각 유지 |
| 상태 API 응답 지연 | 1,251 ms 응답을 16초 뒤 한 번만 재확인해 723 ms로 측정 |

로컬 Docker에서 측정한 값이며 운영 성능을 보장하지 않습니다. [실험 조건과 재현 방법](lab/README.md) · [측정 기록](lab/measurements.csv)

```bash
./gradlew build                     # 서버 테스트 (Docker 필요)
python3 scripts/check-monitor.py    # 화면 흐름 (Docker, Chrome 필요)
sh macos/test.sh                    # 맥 앱 (macOS 필요)
python3 scripts/test_backup.py      # 자동 백업
```

## 로컬 실행

JDK 21, Node.js 24 또는 26, npm, Docker Compose v2, OpenSSL이 필요합니다. Docker를 켜고 실행하세요.

```bash
git clone https://github.com/zohijin-k/MAPI.git
cd MAPI
sh run.sh --build
```

1. [http://127.0.0.1:8083](http://127.0.0.1:8083/)을 열고 **프로젝트 관리**에서 점검할 주소를 등록합니다.
2. **관측 대상 추가**에서 경로를 고르고 **지금 관측**으로 한 번 확인합니다.
3. 주기를 정하고 **자동 관측**을 켭니다.

처음에는 MAPI 자신의 웹과 상태 API만 허용됩니다. 다른 서비스는 [허용 목록 예시](monitor.example)를 참고해 `monitor.local`에 추가한 뒤 `sh run.sh`를 다시 실행하세요. 처음 만들어지는 `.env`에는 DB 비밀번호가 들어 있으니 지우지 마세요.

중지는 `docker compose -p mapi-v2 stop`, 재개는 `docker compose -p mapi-v2 start`입니다. 맥 메뉴 앱은 [별도로 설치](macos/README.md)합니다.

### 매일 자동 백업 (macOS)

점검 기록은 다시 만들 수 없으므로 자동 백업을 켜 두는 것이 좋습니다. 한 번 실행하면 하루에 한 번 `~/mapi-backups`에 저장하고 최근 30개를 남깁니다.

```bash
sh scripts/backup.sh install
```

이틀 넘게 백업하지 못하면 맥 알림을 보냅니다. [상태 확인과 복원 방법](OPERATIONS.md#백업과-복원-연습)

### 이전 버전에서 업데이트

현재 버전은 [v2.2.0](RELEASE.md)이고 맥 앱은 1.10입니다. v2.1.0에서 올리면 자동 재확인, 장애 기록, 아침 브리핑, DB 자동 백업을 쓸 수 있습니다. 재확인을 세 번까지 늘리고, 맥 절전으로 끊긴 점검을 장애에서 빼고, 같은 원인의 장애를 한 건으로 묶는 기능은 v2.2.0 이후 `main`에 추가됐습니다.

1. [DB를 백업](OPERATIONS.md#백업과-복원-연습)합니다.
2. 원래 설치 폴더에서 새 코드를 받고 `sh run.sh --build`를 실행합니다. DB 구조는 서버가 시작할 때 자동으로 바뀌고, 기존 점검 기록에서 과거 장애도 정리됩니다.
3. 맥 앱을 쓴다면 [다시 빌드해 교체](macos/README.md)합니다. 이전 앱은 재확인 중인 오류도 바로 알릴 수 있습니다.

이전 버전으로 돌아가려면 서버만 되돌리지 말고 백업한 DB도 함께 복원하세요.

### 가상 데이터로 살펴보기

등록할 서비스가 없어도 화면을 둘러볼 수 있습니다. 데모를 종료하면 데이터도 사라집니다.

```bash
./gradlew demo                      # http://127.0.0.1:18083, Ctrl+C로 종료
cd frontend && npm run examples     # 다른 터미널에서 예시 API와 기록 추가
```

## 한계

- 맥에서 실행하므로 맥이 잠들거나 Docker가 꺼지면 점검도 멈춥니다. 상시 서버에서의 운영은 아직 검증하지 않았습니다.
- 자동 백업은 같은 맥에 저장됩니다. 맥의 고장이나 분실에 대비하려면 다른 곳에 따로 복사해야 합니다.
- 원인은 추정입니다. 배포 서버의 로그나 지표는 읽지 않으므로 확정하려면 직접 확인해야 합니다.
- 인증이 필요한 경로와 여러 단계를 거치는 화면 흐름은 점검하지 않습니다.

## 문서

[시스템 구조](docs/ARCHITECTURE.md) · [데이터베이스](docs/DATABASE_DESIGN.md) · [API 명세](docs/API_SPEC.md) · [관측 정책](docs/MONITORING_POLICY.md) · [보안 정책](docs/SECURITY_POLICY.md) · [v2.2.0 릴리스 노트](RELEASE.md)

## 라이선스

직접 작성한 소스 코드에는 [MIT 라이선스](LICENSE)를 적용합니다. 로고, 아이콘, 스크린샷은 제외합니다. 외부 구성 요소는 각각의 라이선스를 따릅니다. [파일별 범위](THIRD_PARTY.md)
