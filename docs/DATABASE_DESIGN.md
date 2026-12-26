# 운영 데이터 · Flyway V5·V6

monitor_project가 프로젝트 ID와 표시 이름, 저장소 링크를 보유한다. monitored_service.project_id가 주소별 기존 행을 연결한다. monitor_control은 전체 예약 중지 여부를 한 행으로 저장한다. 환경과 서비스는 monitored_service에 함께 저장한다. 동일한 환경·기본 주소는 한 번만 등록한다. 이름과 링크는 식별 정보이며 호출에 사용하지 않는다. 서비스는 ACTIVE, PAUSED, ARCHIVED를 오간다. 경로를 수정해 기존 관측 조건을 덮지 않는다.

monitored_endpoint는 service_id 외래키와 path, kind, verified, minutes, due, KST 기준 spent_on과 spent, kind에서 생성한 observation_type을 보유한다. observation은 endpoint_id, 요청 시각, 수동·예약 구분, 최종 상태, 실패 코드, 전체 소요 시간, 최종 수신량, 시도 횟수와 첫 상태, JSONB 구조, 비교 포인터와 변화 플래그, 당시 next_due를 보유한다. 서비스·경로 삭제 API는 제공하지 않는다.

provider_budget의 provider 폭을 300자로 확장해 ops: 접두사와 기본 주소로 구분한다. V1~V4 SQL 파일은 원본 그대로다. 이전 DB에 적용하기 전에 백업하고 동일한 볼륨과 계정을 명시해야 한다. 기본 mapi-v2 프로젝트는 과거 프로젝트의 물리 볼륨을 자동으로 열지 않는다.

## 기존 Playground 데이터

# PostgreSQL 저장 설계

`api_definition.id (1) ← api_execution.api_id (N)`

|테이블|저장 내용|
|---|---|
|api_definition|BIGINT IDENTITY 기본키, name, method, 선택한 대상 별칭 target|
|api_execution|BIGINT IDENTITY 기본키, api_id 외래키, method 스냅샷, requested_at, responded_at, duration_ms, external_status, success, failure, 관찰 결과 observation(JSONB)|

ID는 PostgreSQL이 발급한다. 같은 이름의 독립적인 실험을 허용한다. 시퀀스에 빈 번호가 생길 수 있고 동시 실행의 ID 순서가 완료 순서와 항상 일치하지는 않는다. API별 이력은 (api_id, id DESC) 인덱스로 탐색한다. 이력 삭제가 따라 일어나지 않도록 외래키를 유지한다. JPA에서는 부모 ID만 보유해 목록마다 부모를 추가로 읽지 않는다.

## Phase 3 호출 예산

[V3](../src/main/resources/db/migration/V3__provider_budget.sql)는 provider_budget을 추가한다. provider별로 KST 날짜와 사용 횟수, 현재 실행 UUID 및 만료 시각, 대기 종료 시각, 직전 공개 쿼리와 완료 시각을 보관한다. [예약과 해제](../src/main/java/io/github/zohijink/mapi/service/CallBudget.java)는 외부 요청에 걸친 트랜잭션을 만들지 않는다. 기존 observation은 새 report가 없어도 읽힌다. 사용량과 일일 한도는 로컬 정책이며 이력은 마지막 전송의 상태와 개별 시도 요약을 함께 담는다.

## 트랜잭션

등록과 실행 결과 저장은 각각 한 번의 쓰기 트랜잭션이다. PostgreSQL 기본 READ COMMITTED에서 실행은 추가만 한다. 정의는 수정 가능하다. 실행은 API 조회를 끝낸 뒤 HTTP 통신을 수행하고 결과를 저장한다. 외부 호출과 DB를 동시에 커밋할 수 없으므로 통신 후 프로세스가 종료되거나 저장이 실패하면 이력이 누락될 수 있다. 같은 요청을 다시 보내면 새 실행이다. 정확히 한 번 실행을 보장하지 않는다.

Flyway가 버전별 SQL을 적용하고 Hibernate가 매핑을 검증한다. 기존 메모리 목록은 이전할 영구 원본이 없다. Compose의 명명된 볼륨은 컨테이너 교체 후에도 유지하며 볼륨 자체를 지우면 데이터도 사라진다.

## 스키마 확인과 운영

[최초 마이그레이션](../src/main/resources/db/migration/V1__api_and_execution.sql)이 열의 실제 정의다. 새 스키마 변경은 후속 버전 SQL로 추가한다. 실행의 method는 GET, duration_ms는 0 이상이다. 외부 상태가 있으면 100~599여야 하며 responded_at도 있어야 한다. success가 참이면 failure가 없고 상태는 2xx여야 한다. 200과 INVALID_JSON의 조합은 유효하다.

시간은 Instant를 PostgreSQL timestamptz에 맞게 마이크로초로 맞춘다. 외부 응답을 받지 못해도 요청 시각과 경과 시간은 기록한다. 상태·시간 등 자주 비교하는 값은 열로, 구조가 매번 달라지는 관찰 정보는 JSONB로 저장한다. 본문 값은 저장하지 않는다. 필드명 자체에 개인정보가 담길 수 있으므로 비식별 시험 데이터만 사용한다. 행 수 보존 기한은 아직 없으며 장기 운영 전 정리가 필요하다.

Compose에서 별도 도구 설치 없이 관계를 확인하는 예시

```sh
docker compose -p mapi-final exec db psql -U mapi -d mapi
```

```sql
SELECT a.id AS api_id, a.name, e.id AS execution_id,
       e.external_status, e.success, e.failure,
       e.observation ->> 'bytesRead' AS bytes_read
FROM api_definition a
LEFT JOIN api_execution e ON e.api_id = a.id
ORDER BY a.id DESC, e.id DESC LIMIT 20;
```

LEFT JOIN은 실행이 없는 등록도 보여 준다. 격리 시험 서버의 일회용 DB는 별도이므로 Compose DB에 시험 이력이 보이지 않는 것이 정상이다. API 명칭·대상 별칭은 정의에서 조회한다. 별칭의 실제 연결 주소를 바꾸면 다음 실행 대상도 바뀐다. V1 이력에는 URL과 IP가 없다. V2 이력은 공개 URL과 검증한 파라미터만 기록하고 고정 IP 설정은 기록하지 않는다.

## V2 설계

api_definition에 설명, 문서 주소, 페이지 및 형식 기본값, 삭제 표시와 버전을 추가한다. 기존 행은 활성 상태로 이관한다. FK와 V1을 유지하고 삭제는 표시만 바꾼다. 실행을 시작한 뒤 삭제해도 진행 중인 요청은 저장할 수 있다. 실행 당시 이름과 대상 별칭, 공개 요청 정보는 기존 observation JSONB에 추가하며 구형 이력의 누락 정보는 추정하지 않는다. 전체 최신순 조회는 PK, 활성 목록은 부분 인덱스를 사용한다.

[V2 SQL](../src/main/resources/db/migration/V2__manage_api.sql)에서 page_no, num_of_rows, response_type에 CHECK를 둔다. 정의 변경은 ApiService의 짧은 트랜잭션 안에서 수행한다. JPA @Version은 같은 버전을 읽은 쓰기 트랜잭션끼리 충돌할 때 커밋 하나를 거절한다. 브라우저가 오래 열려 있다가 나중에 시작한 PUT은 최신 행을 다시 읽으므로 이전 화면 덮어쓰기까지 막으려면 If-Match 같은 조건부 요청이 필요하다.

논리 삭제는 FK와 실행을 보존하지만 개인정보 파기 방식으로 사용할 수 없다. 저장 공간과 보존 기간은 별도 결정이 필요하다. 정의를 수정한 뒤에도 같은 API ID의 두 실행은 비교 가능하다. 요청 URL과 파라미터가 다른지 먼저 확인한다. slow 정렬에는 별도 인덱스를 만들지 않았다. 실제 이력 규모에서 실행 계획을 확인한 뒤 추가한다.

```sql
SELECT count(*) AS calls, count(*) FILTER (WHERE success) AS succeeded,
       avg(duration_ms) AS average_ms FROM api_execution;
SELECT id, name, deleted, version FROM api_definition ORDER BY id DESC;
SELECT id, observation->>'format', observation->'shape'->'nodes'->0
FROM api_execution ORDER BY id DESC LIMIT 5;
```

## 장애 기록

[V9](../src/main/resources/db/migration/V9__incident_ledger.sql)는 incident와 probe_event를 추가한다. incident는 자동 관측의 연속 실패 한 건을 한 행으로 저장하고 시작·종료 관측을 참조한다. 경로마다 진행 중인 장애는 부분 고유 인덱스로 하나만 허용한다. 관측 결과와 장애 기록은 같은 트랜잭션에서 저장한다. 마이그레이션이 기존 관측에서 과거 장애의 경계를 복원하고, 앱이 시작될 때 [같은 규칙](../src/main/java/io/github/zohijink/mapi/monitor/Incidents.java)으로 추정 원인과 종료 방식을 채운다.

probe_event는 최근 20건만 남는 점검기 상태 파일을 1분마다 읽어 중복 없이 보존한다. 맥과 공유하는 폴더는 읽기가 몇 분씩 멈출 수 있으므로 [전용 스레드 하나](../src/main/java/io/github/zohijink/mapi/monitor/ProbeWatch.java)만 상태 파일을 읽는다. 화면 조회와 예약 작업은 최대 0.5초 기다린 뒤 마지막으로 읽은 값을 쓰고, 150초 넘게 새로 읽지 못하면 미확인으로 본다. MAPI가 꺼진 동안 20건을 넘겨 밀려난 기록은 복원할 수 없다. HTTP 재시도와 기관 재점검은 observation에 이미 있으므로 따로 복사하지 않는다.

[V10](../src/main/resources/db/migration/V10__host_sleep.sql)은 host_sleep을 추가한다. 서버가 15초 이상 멈춘 구간의 시작과 끝만 저장한다. 컨테이너는 맥의 절전 알림을 받지 못하므로 [5초마다 확인하는 시각](../src/main/java/io/github/zohijink/mapi/monitor/SleepWatch.java)이 건너뛴 만큼을 절전으로 본다. Docker를 일시 정지해도 같은 기록이 남는다. 서버를 껐다 켠 시간과 V10 이전의 절전은 기록하지 않으므로 이전 장애의 추정 원인은 바뀌지 않는다.

[V11](../src/main/resources/db/migration/V11__sleep_is_not_an_incident.sql)은 monitor_history 뷰 끝에 asleep 열을 추가하고 원인이 HOST_SLEEP인 incident에 부분 인덱스를 만든다. 자동 재확인 일정이 열린 incident를 기준으로 하므로 절전으로 끊긴 기록도 지우지 않는다. asleep은 저장하지 않고 조회할 때 incident의 원인으로 계산한다.

[V12](../src/main/resources/db/migration/V12__one_cause_one_incident.sql)는 기관 점검기 장애의 추정 원인을 비워, 앱이 시작될 때 넓어진 기준으로 다시 채우게 한다. 묶음은 저장하지 않고 조회할 때 related로 계산한다. incident의 행과 시작·종료 시각은 바꾸지 않는다.

[V13](../src/main/resources/db/migration/V13__source_failure_reason.sql)은 incident에 reason을 추가한다. 점검기는 마지막 결과 하나만 저장하므로, 기관이 왜 실패했는지 복구 뒤에도 볼 수 있게 허용된 이유 코드만 옮겨 적는다. 기관 원문은 저장하지 않으며 이전 장애의 이유는 알 수 없어 비워 둔다.

## 프로젝트 삭제와 기록 보존

[V7](../src/main/resources/db/migration/V7__project_removal.sql)에서 monitored_service.state에 DELETED를 추가했다. 프로젝트 전체를 삭제할 때 모든 주소의 automatic을 끄고 소속 경로의 minutes를 0, due를 NULL로 바꾼다. 기존 프로젝트·주소·경로와 observation의 참조는 유지한다. DELETED 주소는 복원 및 편집 대상에서 제외된다. 새로 등록하는 경우에는 별도 ID를 사용하고 같은 환경·주소·경로의 당일 사용 예산을 승계한다.
