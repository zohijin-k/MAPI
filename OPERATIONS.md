# MAPI 운영과 복구

[처음 설치](QUICKSTART.md) · [관측 정책](docs/MONITORING_POLICY.md) · [맥 메뉴](macos/README.md) · [릴리스 절차](RELEASE.md)

## 노란불이나 빨간불이 켜지면

모니터에서 신호등을 누르거나 맥 메뉴에서 항목을 선택합니다. 과거 알림은 최신 결과부터 확인하세요. 화면을 여는 동작은 저장된 기록만 읽습니다.

- **노란불**에서 응답 시간만 느리다면 다음 자동 관측을 기다립니다. 같은 경로의 최신 5건 중 3건 이상이 목표를 넘고 응답 검사를 통과했다면 느렸던 시각의 서버 로그와 DB·외부 요청 시간을 비교합니다. 표본이 적거나 이력을 읽지 못하면 추세를 단정할 수 없습니다.
- **빨간불**은 HTTP 코드와 본문을 따로 봅니다. HTTP 200이어도 상태 API 본문이 비정상일 수 있습니다. 여러 로컬 상태 경로의 최신 실패가 선택한 시각 전후 5분 안에 모이면 공통 점검기를 먼저 확인합니다. 같은 원인인지는 로그로 검증하세요.
- **지금 한 번 확인**은 수동 요청 1회를 사용하며 다음 예약이 미뤄질 수 있습니다. 화면의 잔여량은 해당 경로 기준입니다. 주소 단위 한도와 동시 실행 여부는 서버가 최종 확인합니다. 자동 실패 후 수동 성공만 확인된 경우 다음 자동 결과까지 기다립니다.

## 자동 재시작과 복구

서버와 PostgreSQL에 `restart: unless-stopped`를 적용합니다. Docker가 실행 중일 때 컨테이너의 프로세스가 종료되면 Docker가 다시 시작합니다. 직접 중지하면 다시 시작할 때까지 중지 상태가 유지됩니다. 실행 중인 프로세스가 응답하지 않는 경우에는 상태 검사만으로 재시작되지 않습니다.

- 로그인 후 자동 관측을 재개하려면 Docker Desktop이 시작되고 두 컨테이너가 실행되어야 합니다. 알림을 받으려면 [메뉴 앱](macos/README.md)의 로그인 실행도 켭니다. 맥이 잠든 동안은 관측이 중단됩니다.
- 기본 프로젝트의 상태는 `docker compose -p mapi-v2 ps`로 확인합니다. 앱과 DB가 모두 healthy인지, 모니터에서 다음 관측과 최신 기록이 정상인지 확인하세요.
- 기존 설치의 설정 파일이 없다면 원래 설정을 복구한 뒤에만 컨테이너를 새로 만드세요. 기존 DB 볼륨에 새 비밀번호를 생성해도 DB 비밀번호가 바뀌지 않습니다. `run.sh`는 같은 Compose 프로젝트의 DB 볼륨이 있고 설정과 비밀번호가 모두 없으면 시작 전에 중단합니다.
- 이 문서의 명령은 기본 프로젝트 이름을 사용합니다. `MAPI_PROJECT`를 지정해서 설치했다면 모든 명령에서 `mapi-v2` 대신 지정한 이름을 사용하세요.

## 경로를 추가하기 전

1. 자신의 서비스이거나 관측 권한이 있는지 확인합니다. 읽기 전용 공개 URL과 호스팅 제공자가 확인한 공개 IPv4가 필요합니다. 인증 정보와 쿼리 문자열을 넣지 않습니다.
2. 새 설치라면 `monitor.example`의 두 Local 행을 유지하고 필요한 행만 복사합니다. 기존 파일을 덮어쓰지 않습니다. 첫 확인은 manual로 시작합니다. 환경·종류·정책·URL·고정 IPv4·시간 제한(ms)·하루 전송 한도를 입력합니다. 한 행에는 한 경로만 둡니다.
3. `./gradlew checkRoutes -ProutesFile=monitor.example`로 예시를 검사합니다. 본인이 관리하는 파일은 같은 명령의 파일 이름을 바꿔 검사합니다. 행 번호는 주석과 빈 줄을 포함합니다. 검증기는 HTTP 요청이나 DNS 조회를 하지 않습니다. Gradle 최초 실행은 빌드 도구와 의존성을 내려받을 수 있습니다.
4. 설치한 원래 폴더에서 파일과 Compose 프로젝트를 확인한 뒤 `sh run.sh`로 다시 읽습니다. 경로 목록은 전체가 교체됩니다. **지금 관측**으로 응답을 확인합니다. 자동화가 필요하면 Local 또는 Production 경로의 정책을 auto로 바꾸고 다시 검사합니다. 웹에서 주기와 호출량을 확인한 뒤 켭니다.

| 증상 | 먼저 확인할 것 | 복구 확인 |
| --- | --- | --- |
| 파일 행 오류 | 열 개수, 정수 범위, 같은 환경·주소·경로 중복, 호스트별 IP 일치 | 파일 재검사 성공 |
| 허용 해제됨 | 등록 환경, 주소, 종류, 경로가 모두 같은지 비교 | 허용된 경로만 수동 검사 가능 |
| 연결 실패 | 서버 동작, 인증서, 호스팅 주소와 승인된 IP 변경 여부 | 제공자 확인 후 설정 갱신, 수동 성공 |
| HTTP 오류 | 코드와 배포 경로 확인. 429이면 대기 기한 준수 | 수동 성공 후 자동 재확인 |
| 한도 초과 | 경로와 주소 한도, 수동 검사 및 재시도 횟수 | 주기를 늘리고 한국 시간 자정 이후 확인 |
| 메뉴의 물음표 | Docker, 로컬 서버, 포트 일치 여부 | 서버 재기동 후 기록 새로고침 |

## 백업과 복원 연습

설치 폴더와 Compose 프로젝트를 먼저 확인합니다. 백업은 개인 데이터입니다. 저장소 밖에 접근을 제한한 폴더를 사용하고 원본 .env와 허용 목록도 별도로 보호합니다. 정리가 필요하면 먼저 보존 기간을 결정합니다. 이 버전은 관측 기록을 자동 삭제하지 않습니다.

아래는 사용자가 직접 실행하는 기본 프로젝트 예시입니다. 다른 설치라면 프로젝트 이름을 확인합니다. 백업을 만드는 동안 설정을 편집하지 않습니다.

```sh
set -eu
umask 077
backup_dir=$(mktemp -d "$HOME/mapi-backup.XXXXXXXX")
docker compose -p mapi-v2 exec -T db pg_dump -U mapi -Fc mapi > "$backup_dir/mapi.dump"
docker compose -p mapi-v2 exec -T db pg_restore -l < "$backup_dir/mapi.dump" > "$backup_dir/contents.txt"
printf '%s\n' "$backup_dir"
```

자신이 만든 신뢰할 수 있는 파일만 사용합니다. 새 데이터베이스에서 먼저 복원하고 기존 DB에 덮어쓰지 않습니다. 아래 예시는 별도의 PostgreSQL 17 시험 인스턴스에 연결한 터미널에서 실행합니다. 이름이 이미 있으면 중단합니다.

```sh
set -eu
createdb mapi_restore_check
pg_restore --exit-on-error --no-owner -d mapi_restore_check "$backup_dir/mapi.dump"
psql -d mapi_restore_check -c 'select count(*) from monitor_history'
```

같은 버전과 별도 포트로 복구본을 점검합니다. 이전 자동 관측이 시작되지 않도록 외부 경로를 허용하지 않습니다. 프로젝트 수와 기록 건수, 같은 경로의 두 기록 ID 및 비교 결과를 대조합니다. 기존 DB에 연결된 앱은 그대로 유지합니다. 자동 검사는 임시 Testcontainers 안에서만 아래 명령으로 실행할 수 있습니다.

```sh
./gradlew test --tests '*MonitorTests.restoreFixturePreservesProjectHistoryAndComparison'
```

[PostgreSQL 17 백업 안내](https://www.postgresql.org/docs/17/app-pgdump.html)와 [복원 안내](https://www.postgresql.org/docs/17/app-pgrestore.html)를 참고하세요.
