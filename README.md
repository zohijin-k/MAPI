# MAPI

**웹과 API를 따로 점검하고, 지연과 연결 오류를 다시 확인하고 복구 결과를 기록하는 로컬 모니터링 도구**

[English](README.en.md) · [첫 설치](QUICKSTART.md) · [맥 메뉴](macos/README.md) · [운영과 복구](OPERATIONS.md) · [기여 방법](CONTRIBUTING.md) · [자료 출처](THIRD_PARTY.md)

[로컬에서 실행하기](#로컬-실행) · [관측 방식 살펴보기](#관측-방식과-호출-정책)

웹페이지가 열려도 데이터를 불러오는 API가 느리거나 응답 형식이 달라지면 화면이 비어 보일 수 있습니다. MAPI(Map Your API)는 웹과 API의 응답 시간을 따로 기록하고 API 필드의 변화를 추적하기 위해 만든 개인 프로젝트입니다. AI 코딩 도구를 활용했습니다.

## 실행 화면

처음 열면 다크 모드로 시작합니다. 오른쪽 위 **화면 모드**에서 다크, 라이트, 시스템 설정을 선택할 수 있습니다. 선택은 앱이나 브라우저별로 저장됩니다.

### 모니터 신호등

**모니터 → 현재 상태**에서 자동 관측 중인 경로를 탭별로 프로젝트당 하나씩 표시합니다. 수동 경로는 **수동 점검**에서 따로 열 수 있습니다. 자동 관측을 설정하기 전에는 수동 경로가 보입니다. **신호등 안내**를 누르면 위·가운데·아래 칸의 판정 기준과 노란불일 때 할 일을 확인할 수 있습니다. 신호등을 누르면 해당 경로의 관측 기록을 열 수 있습니다.

[![프로젝트 6개의 웹 접근 화면. Atlas는 HTTP 오류, Beacon은 본문 오류, Harbor는 응답 지연입니다.](docs/screenshots/monitor-live.png)](docs/screenshots/monitor-live.png)

세 칸은 같은 요청의 서로 다른 결과를 나타냅니다. 아래는 예시 데이터입니다.

| 위치 | 확인하는 값 | 예시 |
| --- | --- | --- |
| 위 | HTTP 상태 코드 | Atlas는 94 ms 만에 응답했지만 HTTP 503으로 실패했습니다. |
| 가운데 | 응답 시간(ms) | Harbor는 웹 목표인 500 ms를 넘어 620이 노란색으로 표시됩니다. |
| 아래 | 응답 본문 검사 | Beacon은 HTTP 200이지만 HTML 검사를 통과하지 못했습니다. |

### 노란불이 켜지면 어떻게 하나요?

**자동 재확인 대기**가 보이면 누를 필요가 없습니다. 자동 관측을 켠 웹, 공개 JSON, 상태 API, JSON API에서 응답 시간만 목표를 넘기면 MAPI가 한 번 더 측정합니다. 정기 점검에 필요한 한도를 남기고 [재확인 조건](docs/MONITORING_POLICY.md)을 충족할 때만 실행합니다. 기본 설정에서는 보통 다음 15초 주기에 시작합니다. 맥이 잠들어 재확인을 놓쳤다면 같은 예약이 유효하고 다음 점검까지 1분 넘게 남았을 때 다시 확인할 수 있습니다.

상세 화면은 두 응답 시간을 함께 보여 줍니다. 두 번째 응답이 목표를 충족하면 **재확인 정상**, 계속 느리면 **지연 지속**으로 표시하고 다음 예약까지 기다립니다.

수동 점검의 지연이나 일시적 연결 오류에는 **지금 자동 진단**으로 한 번 더 확인할 수 있습니다. 여러 경로에 문제가 있다면 **모두 자동 점검**에서 다시 확인할 대상과 보류 사유를 보고 시작할 수 있습니다. 경로마다 호출 한도를 한 번 사용합니다. 기관 갱신은 따로 설정한 로컬 점검기만 지원합니다.

점검 도중 MAPI가 종료되면 **관측 기록 → 미확인**에서 실행 번호와 마지막 정상 응답 시각을 볼 수 있습니다. 이때는 외부 서버가 요청을 받았을 수 있어 즉시 재전송하지 않습니다. [강제 종료 실험과 서버 1대·2대 비교](lab/README.md)에서 측정 조건, 수신 로그와 재현 명령을 확인할 수 있습니다.


| 표시 | 먼저 할 일 |
| --- | --- |
| 🟢 정상 | 세 칸이 모두 초록이면 해당 요청은 세 검사를 통과했습니다. |
| 🟡 주의 | 한 번 느렸다면 다음 관측을 기다립니다. 최근 5회 중 3회 이상 느렸다면 해당 시간대의 서버 로그를 확인합니다. 본문을 일부만 받았다면 원본을 확인합니다. |
| 🔴 실패 | 신호등을 눌러 HTTP 오류와 본문 오류를 구분하고 조치 안내를 확인합니다. |
| ⚪ 미확인 | 회색 칸은 아직 판정할 수 없습니다. 마지막 관측 시각과 자동 관측 설정을 확인합니다. HTTP 오류로 본문 검사를 건너뛰어도 아래 칸은 회색입니다. |

자동 점검에서 장애가 감지됐다면 수동 확인에 성공해도 다음 자동 관측이 성공할 때까지 주의 상태가 유지됩니다. [신호등 안내 화면](docs/screenshots/signal-guide.png) · [경로별 판정 기준](docs/MONITORING_POLICY.md#모니터-신호등)

### 실패한 기관을 다시 확인하는 과정

맥이 잠에서 깨어난 뒤 기관 점검 기록이 오래돼 빨간불이 켜질 수 있습니다. 이때는 원본을 다시 조회해야 하는지, 호출 한도 때문에 기다려야 하는지 구분해야 합니다. 다음은 **모의 데이터로 재현한 선택 기능**입니다.

| ① 실패한 경로 선택 | ② 기관별 결과 확인 |
| :---: | :---: |
| [![정부24의 상태 검사에서 실패한 세 곳 중 한 곳 또는 세 곳을 선택하는 화면](docs/screenshots/source-check.png)](docs/screenshots/source-check.png) | [![정부24는 정상 응답, 복지로 중앙은 호출 제한, 복지로 지역은 최신 상태 변경으로 재확인 중단](docs/screenshots/source-results.png)](docs/screenshots/source-results.png) |

- 화면을 여는 것만으로는 기관에 요청을 보내지 않습니다. 사용자가 선택한 경로의 최신 실패 기록을 실행 직전에 대조합니다.
- 연동한 점검기는 마지막 조회 후 한 시간이 지나면 원본을 갱신합니다. MAPI는 상태 API를 다시 읽어 결과를 저장하고 다음 예약 시각을 유지합니다.
- 기본 설치에서는 기관 점검기가 꺼져 있습니다. [키 없이 모의 실습하기](QUICKSTART.md#신호등과-재점검-실습) · [연동 구현 안내](docs/API_SPEC.md#로컬-기관-점검기-연결)

### 브라우저를 닫아도 맥에서 확인하는 장애와 복구

로컬 서버가 정해진 주기로 서비스를 점검합니다. [macOS 메뉴 앱](macos/README.md)은 평소 30초마다, 자동 재확인 대기 중에는 5초마다 로컬 서버의 결과를 읽습니다. 메뉴를 열거나 새로고침해도 외부 서비스에 요청을 더 보내지 않습니다.

| 메뉴 막대와 관측 경로 | 상태 표시와 알림 예시 |
| :---: | :---: |
| [![자동 관측 6개 중 Atlas가 HTTP 503으로 실패하고 Harbor가 지연된 맥 메뉴](docs/screenshots/macos-menu.png)](docs/screenshots/macos-menu.png) | [![정상은 초록, 확인 필요는 노랑, 실패는 빨강으로 표시합니다. Atlas의 HTTP 503 실패와 15분 뒤 87 ms 응답 복구 메시지 예시](docs/screenshots/macos-alerts.png)](docs/screenshots/macos-alerts.png) |

- 빨간 점 옆의 **1**은 한 경로가 실패했다는 뜻입니다. 메뉴의 경로나 알림을 누르면 해당 관측 기록이 열립니다.
- 같은 장애는 한 번만 알립니다. 수동 확인이 성공해도 다음 자동 점검까지 기다렸다가 복구를 소리 없이 알립니다.
- 맥이 잠들거나 서버가 꺼져 있으면 새 관측이 중단됩니다. 알림을 받으려면 메뉴 앱을 실행하고 macOS 알림을 허용하세요.

> 예시 데이터로 실행한 앱의 메뉴와 아이콘을 캡처했습니다. 알림은 앱이 생성한 문구로 재구성했습니다. 15분은 이 예시의 관측 주기입니다.

### 프로젝트 관리와 API 테스트

[![MAPI의 웹 루트와 상태 API를 각각 등록한 프로젝트 관리 화면](docs/screenshots/desktop-targets.webp)](docs/screenshots/desktop-targets.webp)

<details>
<summary>다크 모드에서 API 테스트 화면 보기</summary>

![예시 기상 API를 불러와 GET 요청을 준비하는 화면](docs/screenshots/night-test.webp)

</details>

| 프로젝트 등록 | 관측 대상 관리 | API 테스트 |
| :---: | :---: | :---: |
| [![프로젝트 이름과 실행 환경을 입력하는 모바일 화면](docs/screenshots/mobile-register.webp)](docs/screenshots/mobile-register.webp) | [![웹 접근과 상태 API를 개별적으로 확인하는 모바일 화면](docs/screenshots/mobile-targets.webp)](docs/screenshots/mobile-targets.webp) | [![등록 API를 선택하고 요청을 보내는 모바일 화면](docs/screenshots/mobile-test.webp)](docs/screenshots/mobile-test.webp) |

처음에는 **프로젝트 관리**에서 Local 주소를 등록하고 **관측 대상 추가**로 웹 루트(`/`)와 상태 API(`/api/health`)를 선택합니다. 각 경로에서 **지금 관측**을 눌러 확인한 뒤 원하는 주기로 자동 관측을 켤 수 있습니다.

## 핵심 기능

- **모니터**에서 웹 접근, 상태 API, 공개 데이터를 신호등으로 구분하고 새로 장애가 발생한 프로젝트부터 표시
- **프로젝트 관리**에서 환경별 주소와 경로를 등록하고 대상별 관측 주기 설정, 전체 일시중지 및 재개
- **관측 기록**에서 프로젝트·환경·경로·기간별로 조회하고 **기록 비교**를 누르고 같은 경로의 두 실행을 선택해 응답 시간과 필드 변화 비교
- **API 테스트**에서 저장한 GET 요청을 불러와 HTTP 상태, 업무 응답 코드, 헤더, JSON·XML 구조와 데이터 타입 확인

## 시스템 아키텍처

```mermaid
flowchart LR
  A["Spring 스케줄러"] --> B["관측 실행"]
  C["React UI"] -->|지금 관측| B
  C -->|요청 전송| D["API 테스트"]
  B --> E["허용 경로 · 호출 제한 확인"]
  D --> E
  E --> F["HTTP GET"]
  F --> G["웹 접근 판정"]
  F --> H["API · 공개 데이터 분석"]
  G --> I[("PostgreSQL")]
  H --> I
```

**기술 스택** · Java 21 · Spring Boot · React · TypeScript · Vite · PostgreSQL · Flyway · Docker Compose

## 모니터 코드 위치

| 확인할 내용 | 시작 파일 |
| --- | --- |
| 프로젝트 등록과 자동 관측 예약 | [Operations.tsx](frontend/src/Operations.tsx) |
| 신호등 표시와 상태별 우선순위 | [Overview.tsx](frontend/src/monitor/Overview.tsx) |
| 지연·실패 판단과 조치 안내 | [guidance.ts](frontend/src/monitor/guidance.ts) · [NextStep.tsx](frontend/src/monitor/NextStep.tsx) |
| 신호등 안내와 기관별 재점검 | [SignalGuide.tsx](frontend/src/monitor/SignalGuide.tsx) · [SourceRecovery.tsx](frontend/src/monitor/SourceRecovery.tsx) |
| 재점검 조건과 결과 저장 | [Observer.java](src/main/java/io/github/zohijink/mapi/monitor/Observer.java) |
| 과거 알림, 관측 기록, 두 실행 비교 | [History.tsx](frontend/src/monitor/History.tsx) |

[monitor/types.ts](frontend/src/monitor/types.ts)는 관측 시점의 기록과 현재 설정을 구분합니다. [가상 시나리오](frontend/guidance.e2e.mjs)는 화면 열기만으로 외부 점검이 실행되지 않는지도 확인합니다.

## 관측 방식과 호출 정책

| 프로젝트 기본 설정 | API 요청 등록 |
| :---: | :---: |
| ![프로젝트의 기본 주소와 자동 관측을 관리하는 화면](docs/screenshots/settings.webp) | ![허용된 엔드포인트를 선택해 GET 요청을 저장하는 화면](docs/screenshots/api-register.webp) |

| 관측 대상 | 확인하는 내용 | 권장 주기 |
|---|---|---|
| 웹 접근 | HTTP 상태와 HTML 수신 여부 | 30분 |
| 상태 API | HTTP 상태와 JSON의 `status` 값 | 15분 |
| 공개 데이터 | 정적 JSON 파일의 접근 여부와 필드 변화 | 60분 |
| 일반 JSON API | 응답 형식과 필드별 데이터 타입 변화 | 호출 비용에 맞춰 설정 |

**관측 기록**에서는 **기록 비교**를 누른 뒤 같은 경로의 관측 두 건을 선택합니다. **테스트 기록**에서는 체크박스가 항상 보이며 같은 API로 보낸 요청 두 건을 비교할 수 있습니다. 같은 운영 경로를 테스트하면 호출 예산과 대기 제한을 공유합니다. 테스트를 실행해도 모니터의 최근 상태나 다음 예약 시각은 바뀌지 않습니다.

> 새 설치에서는 자동 관측이 꺼져 있고 MAPI 자체 웹과 상태 API만 허용됩니다. 외부 서비스는 [허용 목록 예시](monitor.example)를 참고해 `monitor.local`에 경로를 지정하세요. MAPI가 꺼져 있는 동안은 미관측 구간으로 남습니다.

## 로컬 실행

JDK 21, Node.js 24 또는 26, npm, Docker Compose v2, OpenSSL이 필요합니다. `JAVA_HOME`을 JDK 21로 지정하고 Docker를 실행한 뒤 아래 명령을 입력하세요.

```bash
git clone https://github.com/zohijin-k/MAPI.git
cd MAPI
sh run.sh --build
```

브라우저에서 [http://127.0.0.1:8083](http://127.0.0.1:8083/)을 엽니다. 컨테이너 안에서는 MAPI가 `127.0.0.1:8080`으로 자기 상태를 확인합니다. 처음 생성되는 `.env`와 PostgreSQL 볼륨은 그대로 유지하세요.

직접 중지하려면 `docker compose -p mapi-v2 stop`, 재개하려면 `docker compose -p mapi-v2 start`를 실행합니다. 허용 목록 변경은 원래 설치 폴더에서 `sh run.sh`로 반영합니다. [자동 재시작과 복구](OPERATIONS.md#자동-재시작과-복구)도 확인하세요. 빌드와 테스트는 `./gradlew build`로 실행할 수 있습니다.

### 동시 실행과 조회 부하 확인

Docker를 실행한 뒤 `./gradlew monitorLoad`로 확인합니다. 사용 중인 MAPI와 분리된 임시 PostgreSQL과 로컬 모의 서버를 사용합니다.

- 같은 경로를 32개 요청으로 동시에 점검하는 실험을 세 번 반복합니다. 매회 외부 호출, 경로별 차감, 주소별 차감이 각각 1건인지 검사합니다.
- 관측 이력 5만 건에서 첫 20건과 전체 건수를 조회합니다. 동시 사용자 1명, 8명, 32명 조건마다 320건씩 요청합니다.
- 출력에서 `MONITOR_LOAD GET`을 찾으면 초당 처리량과 p50·p95·p99 지연 시간을 비교할 수 있습니다. 시간은 실행 환경에 따라 달라집니다.

[실험 조건과 결과 해석](CONTRIBUTING.md#monitor-concurrency-and-load)

## 가상 데이터로 살펴보기

실제 서비스와 운영 DB 없이 화면과 검사를 확인할 수 있습니다. 모의 서버와 임시 PostgreSQL은 테스트 실행 환경에만 있고, 데모를 종료하면 데이터도 사라집니다. Docker가 실행 중이어야 하며 화면 검사에는 Google Chrome이 필요합니다.

```bash
./gradlew demo          # http://127.0.0.1:18083, Ctrl+C로 종료
```

다른 터미널에서 예시 데이터를 넣고 화면 흐름을 검사합니다.

```bash
cd frontend
npm run examples        # 예시 API 6개와 실행 기록 24건 추가
npm run test:flows      # API 등록·실행·비교 흐름과 320~1440px, 라이트·다크 화면 검사
```

두 명령은 새로 시작한 데모에서 한 번씩 순서대로 실행합니다. 다시 검사하려면 데모를 종료하고 새로 시작하세요. 포트는 `MAPI_DEMO_PORT`로 바꿀 수 있습니다.

## 관측 기록 조회 성능 확인

저장소 루트에서 `./gradlew measureLocal`을 실행하면 임시 PostgreSQL에 경로 10개와 모의 관측 기록 5만 건을 만듭니다. 전체 건수를 포함한 첫 페이지와 마지막 페이지를 각각 20건씩 조회합니다. 각 페이지를 10회 예열한 뒤 로컬 HTTP 요청 50회의 중앙값과 95백분위를 출력합니다.

2026년 12월 20일 로컬 측정에서 첫 페이지의 중앙값은 9.4 ms, 95백분위는 10.1 ms였습니다. 마지막 페이지는 각각 29.4 ms, 31.6 ms였습니다. 마지막 페이지는 앞의 49,980건을 건너뜁니다. 단일 클라이언트로 순차 조회한 값이며 동시 접속이나 브라우저 렌더링 시간은 포함하지 않습니다.

## 상세 문서

- [시스템 아키텍처](docs/ARCHITECTURE.md) · [데이터베이스 설계](docs/DATABASE_DESIGN.md) · [API 명세](docs/API_SPEC.md)
- [관측 정책](docs/MONITORING_POLICY.md) · [보안 정책](docs/SECURITY_POLICY.md)

## 라이선스

MAPI가 자체 작성한 소스 코드에는 [MIT 라이선스](LICENSE)를 적용합니다. MAPI 로고, 아이콘, 스크린샷은 저장소에 포함하지만 MIT 적용 대상에서 제외합니다. 외부 구성 요소에는 각각의 라이선스가 적용됩니다. [파일별 범위](THIRD_PARTY.md)와 [버전별 변경 사항](RELEASE.md)을 확인하세요.
