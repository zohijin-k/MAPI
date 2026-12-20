# MAPI

**여러 프로젝트의 웹 접근 상태와 API 응답을 따로 확인하는 로컬 모니터링 도구**

[English](README.en.md) · [첫 설치](QUICKSTART.md) · [맥 메뉴](macos/README.md) · [운영과 복구](OPERATIONS.md) · [기여 방법](CONTRIBUTING.md) · [자료 출처](THIRD_PARTY.md)

[로컬에서 실행하기](#로컬-실행) · [관측 방식 살펴보기](#관측-방식과-호출-정책)

웹페이지가 열려도 데이터를 불러오는 API가 느리거나 응답 형식이 달라지면 화면이 비어 보일 수 있습니다. MAPI(Map Your API)는 웹과 API의 응답 시간을 따로 기록하고 API 필드의 변화를 추적하기 위해 만든 개인 프로젝트입니다. AI 코딩 도구를 활용했습니다.

## 실행 화면

### 모니터 신호등

**모니터 → 현재 상태**에서 프로젝트별 웹 접근 상태와 응답 시간을 한눈에 확인할 수 있습니다. 새로 장애가 발생한 프로젝트가 맨 앞에 표시됩니다.

[![예시 프로젝트 6개의 웹 접근 상태. HTTP 503 오류, 지연, 정상 순으로 표시됩니다.](docs/screenshots/monitor-live.png)](docs/screenshots/monitor-live.png)

화면은 로컬 테스트와 모의 데이터로 구성했습니다. Atlas는 HTTP 503으로 실패했고, Harbor는 응답 시간이 620ms로 목표인 500ms를 넘겼습니다. 각 신호등을 누르면 해당 경로의 관측 기록을 확인할 수 있습니다.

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

**관측 기록**에는 수동·자동 관측이, **테스트 기록**에는 직접 전송한 API 요청이 남습니다. 같은 운영 경로를 테스트하면 호출 예산과 대기 제한을 공유합니다. 테스트를 실행해도 모니터의 최근 상태나 다음 예약 시각은 바뀌지 않습니다.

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

## 상세 문서

- [시스템 아키텍처](docs/ARCHITECTURE.md) · [데이터베이스 설계](docs/DATABASE_DESIGN.md) · [API 명세](docs/API_SPEC.md)
- [관측 정책](docs/MONITORING_POLICY.md) · [보안 정책](docs/SECURITY_POLICY.md)

## 라이선스

MAPI가 자체 작성한 소스 코드에는 [MIT 라이선스](LICENSE)를 적용합니다. MAPI 로고, 아이콘, 스크린샷은 저장소에 포함하지만 MIT 적용 대상에서 제외합니다. 외부 구성 요소에는 각각의 라이선스가 적용됩니다. [파일별 범위](THIRD_PARTY.md)와 [버전별 변경 사항](RELEASE.md)을 확인하세요.
