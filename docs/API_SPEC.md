# 운영 HTTP 계약 · v2.2

모든 경로는 로컬 앱 기준이다. 등록·설정은 application/json을 사용한다. /api/health는 MAPI 프로세스의 상태를 반환한다. 관측 조회는 외부 호출을 만들지 않는다.

|요청|결과|
|---|---|
|GET /api/monitor|200. 전체 자동 중지 여부 paused, 허용 routes, 로컬 갱신을 허용한 원본 주소 목록 sourceProbes, 환경별 services 및 endpoints와 latest, 최근 changes 5건. includeDeleted=true는 기록 조회에 필요한 삭제된 주소와 경로도 포함한다|
|PUT /api/monitor/automation|204. JSON의 paused에 true를 보내면 전체 자동 관측만 일시중지한다. false로 재개한다. 누락은 400|
|POST /api/monitor/services|201. Project를 등록하고 숫자 ID 반환|
|PUT /api/monitor/projects/{id}|204. 프로젝트 ID로 공통 name과 project를 수정한다. 링크는 GitHub 저장소 주소 또는 빈 문자열이다. 기존 주소와 이력을 유지한다|
|DELETE /api/monitor/projects/{id}|204. 프로젝트의 모든 주소를 DELETED로 표시하고 자동 실행·주기·예약을 해제한다. 기존 관측 이력은 보존한다. 없는 프로젝트 또는 이미 삭제된 프로젝트는 404|
|POST /api/monitor/services/{id}/endpoints|201. path, kind가 허용된 경우 숫자 경로 ID 반환|
|PUT /api/monitor/services/{id}|204. state는 ACTIVE, PAUSED, ARCHIVED. automatic은 boolean|
|PUT /api/monitor/endpoints/{id}|204. minutes는 0 또는 5~1440 정수. enable은 기본 false로 주소의 자동 설정을 유지한다. 양수와 enable=true를 보내면 필요 시 주소도 활성화한다|
|POST /api/monitor/endpoints/{id}/check|200. 본문은 필요 없다. 관측을 시도하고 저장한 숫자 ID를 반환한다. 대상 HTTP 상태와 구별한다|
|POST /api/monitor/endpoints/{id}/diagnose|JSON `{"observation":123}`으로 화면에서 본 최신 관측 ID를 보낸다. 승인된 자동 관측 경로의 지연 또는 일시 오류만 한 번 확인한다. 200과 새 수동 관측 ID, 상태 변경·일시중지 409, 한도·대기 429. 한도와 대기 규칙을 제외하면 다음 예약을 유지한다|
|POST /api/monitor/endpoints/{id}/recheck-source|JSON `{"observation":123}`으로 최신 실패 ID를 보낸다. [StepNav 연동](SECURITY_POLICY.md#stepnav-로컬-갱신)을 켠 경로만 허용한다. 성공 시 새 관측 ID observation, 원본 갱신 여부 refreshed, 기관 결과 분류 reason, 원본 조회 시각 checkedAt, 후속 GET의 failure를 반환한다. 미승인 403, 상태 변경·일시중지·갱신 미확인 409, 호출 제한 429|
|GET /api/monitor/history|200. 요약 배열. 기본 30건. 다음 페이지가 있으면 판정용 1건을 추가로 반환. withTotal=true이면 {items, total} 반환|
|GET /api/monitor/history/{id}|200. run과 shape 반환. 미분석 시 shape는 null|
|GET /api/monitor/history/{id}/compare?with={other}|200. before, after, diff. 서로 다른 경로 또는 같은 실행은 400|

프로젝트 최초 등록은 projectId를 생략한다. 반환값은 해당 주소의 서비스 ID다. 기존 프로젝트에 주소나 환경을 추가하려면 GET 결과에서 services[].project.projectId를 가져와 같은 name과 project 링크로 등록한다. 프로젝트 ID와 서비스 ID를 구별한다. 등록된 환경과 기본 주소 조합은 중복 등록할 수 없다. 삭제 후 같은 환경과 주소를 새로 등록하면 새 ID가 발급된다. 새 경로는 다시 수동 확인해야 하며 동일 경로의 당일 예산 사용량은 이어진다.

- routes는 environment, origin, path, kind, automatic(자동 허용), timeoutMs, dailyLimit을 반환한다. 정책 허용과 서비스별 automatic(실제 설정)은 별개다.
- endpoints는 id, path, kind, observationType, verified, minutes, due, latest, used, lastFailure, failedAt, failureSince를 담는다. failedAt은 마지막 오류 시각이다. failureSince는 같은 엔드포인트에서 현재 연속 실패가 시작된 시각이다. 성공 또는 과거 본문 상한 초과 기록으로 연속 실패가 끝나면 null이다. due는 호출 대기를 반영한 예약 시각이다. 전체 중지 시 예약을 보존한다.
- WEB과 정적 JSON은 Deployment, HEALTH와 명시적 API_JSON은 API다. 자동 허용 경로를 수동으로 성공시킨 뒤 minutes 지정과 서비스 automatic 활성화가 필요하다. 개별 끔은 minutes=0이다. 마지막 주기를 끄면 주소의 automatic도 꺼진다. 중지·보관 중인 주소 또는 자동 관측을 꺼 둔 주소에 다른 경로의 주기가 남아 있으면 개별 활성화를 409로 거부한다.

등록 예시는 새 Compose 설치 기준이다. 기본 주소는 컨테이너에서 보는 주소다. Local과 Mock은 포트 1024~65535를 지정한다. Preview와 Production은 공개 HTTPS 도메인을 사용한다. 설명·프로젝트가 없으면 빈 문자열을 보낸다.

```json
{"name":"MAPI","category":"백엔드","description":"자체 상태","project":"","environment":"Local","origin":"http://127.0.0.1:8080"}
```

```json
{"path":"/api/health","kind":"HEALTH"}
```

- 관측 기록의 선택 조건은 project(프로젝트 숫자 ID), environment, type(Deployment 또는 API), kind(WEB·JSON·HEALTH·API_JSON), service, endpoint, result(all·success·failure·change·unknown), from(포함), until(제외), ascending(기본 false), page(0부터), size(1~30, 기본 30), maxId(포함, 생략 가능), withTotal(기본 false)이다. withTotal=true이면 items에는 현재 페이지의 요약만 최대 size건 담고 total에는 같은 필터와 ID 상한을 적용한 전체 건수를 담는다. 같은 조건으로 페이지를 넘길 때는 최초 조회 시점의 최대 관측 ID를 maxId로 유지한다. 시간은 ISO 8601 Instant다. 예를 들어 /api/monitor/history?result=failure&from=2026-12-15T15:00:00Z 로 조회한다.
- V8에서 run에 runState(COMPLETED 또는 UNKNOWN), reservedAt, leaseUntil, lastConfirmedAt을 추가했다. 진행 중인 실행은 노출하지 않는다. UNKNOWN에서는 at이 예약 시각이며 attempts는 예약한 시도 수다. status와 failure는 null이며 ms와 bytes의 0은 측정값으로 해석하지 않는다. lastConfirmedAt은 이전에 전체 정상 수신한 시각으로 기록이 없으면 null이다. 미확인 행은 성공·실패 필터와 비교에서 제외하고 result=unknown으로 조회한다. 과거 마이그레이션 이전 기록은 예약과 만료 시각이 null이다.
- V11에서 run에 asleep을 추가했다. 원인이 HOST_SLEEP인 장애에 속한 자동 관측의 연결 오류와 시간 초과에서만 참이다. 맥이 깨어 있을 때도 실패해 원인이 바뀌면 이전 관측의 값도 거짓이 된다. failure 값은 그대로 둔다.
- 운영 보고서 unknown은 자동 미확인 건수다. checks와 passed에 포함하지 않는다. recent의 interrupted가 true이면 중간에 미확인 실행이 있어 해당 복구 시간을 평균에 포함하지 않는다. recent의 한 건은 같은 원인으로 추정한 묶음이다. names와 paths는 함께 실패한 프로젝트와 경로 수이고, 나머지 값은 먼저 실패한 경로의 것이다. end는 모든 경로가 복구된 시각이다.
- run은 id, endpoint, at, automatic, status, failure, ms, bytes, complete, attempts, firstStatus, previous, changed, scopeChanged, projectId, environment, observationType, kind, nextDue를 담는다. 실패 사유는 TIMEOUT, NETWORK_ERROR, HTTP_ERROR, BODY_TOO_LARGE, INVALID_JSON, INVALID_HTML, UNHEALTHY 중 하나다. status는 응답을 못 받으면 null이다. nextDue는 관측 완료 시의 예정 시각으로 예약이 없거나 중지됐거나 과거 기록이면 null이다. WEB의 2xx HTML은 크기 상한을 넘겨도 접근 성공과 complete=false를 함께 기록하고 shape는 null로 둔다.
- diff.coverage는 COMPLETE, PARTIAL, UNAVAILABLE이다. changes의 ADDED, REMOVED, TYPE은 각각 추가 관찰, 미관찰, 타입 변화다. changed가 null이면 변화 여부를 확정할 수 없다.
- 400은 형식·요청 조건, 403은 경로 또는 출처 제한, 404는 없는 항목, 409는 중복·일시중지·예약 불가, 429는 예산·대기다. 5xx라면 즉시 반복하기 전에 이력을 확인한다. [예약 규칙](MONITORING_POLICY.md)

## API 테스트

격리 시험 서버는 `http://127.0.0.1:18083`이다. Compose 기본 주소는 `http://127.0.0.1:8083`이다. 등록과 수정은 JSON을 사용한다. 실행은 저장된 GET 정의에 한정한다. 브라우저에서 자유 URL은 받지 않는다.

- `GET /api/catalog`의 projects는 재사용 가능한 monitor-{경로 ID} 별칭과 프로젝트 이름의 맵이다. targets에는 기존 별칭과 이 경로의 URI가 있다. 운영 경로에는 별도 쿼리를 지정할 수 없다. 비활성·미검증·수동 전용·웹 경로는 제외한다.
- `POST /api/apis/{id}/executions?preview=true`는 201과 함께 run에 기존 실행 결과, body에 값과 필드가 제한된 미리보기를 반환한다. 부분 수신 또는 분석 불가 시 body는 null이다. XML은 안전하게 파싱한 트리를 화면에서 다시 표시한다. 기본 요청은 기존 실행 결과 한 건을 반환한다.
- `GET /api/executions/search`는 items와 total을 반환한다. api는 등록 ID, success는 true 또는 false, from은 포함, until은 제외하는 ISO 시각이다. page·size·sort는 기존 이력과 같다. 날짜를 직접 선택하면 화면이 한국 시간으로 자정 경계를 계산한다.

|요청|정상 응답|의미|
|---|---|---|
|GET /api/health|200|기존 service=MAPI, status=UP. 프로세스 응답 확인용|
|POST /api/apis|201|등록된 API|
|GET /api/apis|200|API 배열, ID 내림차순|
|GET /api/apis/{id}|200|API 한 건|
|POST /api/apis/{id}/executions|201|본문 없이 실행하고 저장한 이력 반환|
|GET /api/apis/{id}/executions|200|해당 API의 이력 배열, ID 내림차순|
|GET /api/executions/{id}|200|실행 한 건|

목록은 `page=0&size=20`부터 시작한다. size는 1~100이다. 없는 API의 이력 조회는 404, 있는 API에 이력이 없으면 200과 빈 배열이다.

등록 예시

```json
{"name":"회원 조회","method":"GET","target":"sample"}
```

- name은 공백만으로 구성할 수 없고 최대 100자다. method는 GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS 중 하나다. 응답에는 숫자 id가 추가된다.
- target은 생략 가능하다. 기본 설정에서 `{"name":"목록","method":"GET"}`으로 등록하면 target은 null이다. sample은 운영자가 설정한 경우에만 허용한다. URL 등 정의되지 않은 필드는 400이다.
- 400은 형식·값 오류, 404는 없는 ID, 422는 GET이 아니거나 현재 실행할 대상이 없는 경우다. 오류에는 code와 message가 있다.
- 201은 MAPI가 이력을 저장했다는 뜻이다. 외부 HTTP 상태는 externalStatus에서 읽는다. 실패한 실행도 저장되면 201이다.

## 기관 실행

다음 기관 옵션은 tago, kma 대상에만 적용한다.

- `GET /api/catalog`은 targets와 함께 previews에 기관별 공개 기본 쿼리를 반환한다. 시각은 실행 때 재계산된다. 등록 시 선택한 항목만 덮어쓰고 나머지 필수값은 어댑터가 보완한다. TAGO의 _type과 기상청의 dataType을 구별한다.
- `POST /api/apis/{id}/executions`의 로컬 409는 진행 중 또는 직전 중복, 로컬 429는 대기 또는 일일 예산 소진이다. 둘 다 REQUEST_REJECTED이며 새 이력이 없다. 기관의 HTTP 429는 저장 성공 시 201과 externalStatus 429로 반환된다.
- `observation.report`에는 provider, parameters, code, page, attempts, used, limit, blockedUntil이 있다. page는 pageNo, numOfRows, totalCount, pages, hasNext, received를 담는다. page와 code는 판정할 수 없으면 null이다. 이전 이력은 report가 null이다.
- format은 JSON, XML, UNPARSED, INCOMPLETE 중 하나다. HTTP 성공 뒤에도 API_ERROR, INVALID_XML, INVALID_JSON, INVALID_ENVELOPE, INVALID_PAGE가 가능하다. durationMs는 최초 전송부터 한도 갱신까지, attempts는 각 전송의 상태·실패·소요 시간이다. 응답 시각, 크기와 구조는 최종 시도 기준이다.
- JSONB에는 공개 요청 URL과 제한된 결과만 들어간다. 인증키·헤더 원문·응답 원문은 제외한다.

## 기존 실행 결과 읽기

요청에 지정한 이름과 target은 API 상세에서 확인한다.

|필드|의미|
|---|---|
|id, apiId, method|실행 식별자, API 식별자, 외부 요청 메서드. 두 ID는 서로 다른 순서로 발급된다.|
|requestedAt, respondedAt|UTC 요청 시작과 유효한 응답 헤더를 받은 시각. 헤더를 받지 못하면 respondedAt은 null이다.|
|durationMs|HTTP 클라이언트 호출 시작부터 본문 수신 종료 또는 중단까지의 경과 시간. 분석 및 DB 쓰기 시간은 제외한다.|
|externalStatus|외부 상태 코드. 정상적인 응답 상태를 얻지 못하면 null이다.|
|success, failure|2xx이고 본문을 모두 읽고 JSON으로 분석했으며 대상별 업무 오류가 없으면 true와 null이다.|
|observation.requestHeaders|코드가 지정한 Accept 값. 전송 실패 시 도달을 증명하지 않는다.|
|observation.responseHeaders|응답에서 추출한 Content-Type의 미디어 타입과 숫자 Content-Length와 초로 변환한 Retry-After. 형식이 잘못된 대기 지시는 60초로 처리한다.|
|observation.bytesRead, bodyComplete|헤더를 제외하고 읽은 본문 바이트와 끝까지 읽었는지 여부. false이면 전체 크기를 알 수 없다.|
|observation.shape|분석 불가 시 null, 가능하면 nodes와 truncated를 포함한다.|

nodes는 루트부터 순서대로 기록한다. 첫 노드의 type으로 OBJECT와 ARRAY를 구분한다. 자식의 parent는 부모 노드가 위치한 0부터 시작하는 번호다. 객체 자식은 field에 키를, 배열 원소는 index에 순번을 갖는다. 타입은 OBJECT, ARRAY, NUMBER, STRING, BOOLEAN, NULL이다. JSON 리터럴 null은 관찰 가능한 NULL 한 개다. 필수 여부, 향후 배열의 모든 타입, 문자열의 날짜 형식 등은 추정하지 않는다.

### 실패 우선순위

|순서|failure|예시|
|---|---|---|
|1|TIMEOUT, NETWORK_ERROR, BODY_TOO_LARGE|시간 초과, 연결 단절 또는 잘못된 프로토콜, 본문 한도 초과. 받은 상태가 있으면 보존한다.|
|2|HTTP_ERROR|완독한 302, 404, 503 등. JSON이면 구조도 남는다.|
|3|API_ERROR, UNSUPPORTED_XML|모의 business 응답의 업무 오류 또는 XML 추정 본문|
|4|INVALID_JSON|2xx지만 비어 있는 204, 깨진 JSON, 중복 키, 연속된 여러 문서, 파서 제한 초과 등|

Content-Type은 관찰 정보로 남긴다. 실제 분석은 본문 파싱 결과에 따른다. 크기 판정은 선언한 길이와 독립적이다. 65,536바이트까지 허용하고 한 바이트를 더 읽으면 중단한다. 이때 bytesRead는 65537, bodyComplete는 false다. 구조는 루트를 깊이 0으로 하여 8까지, 128개 노드까지 저장한다. 64자를 넘거나 제어 문자가 있는 키는 생략한다. 구조를 일부 생략하면 truncated가 true다. 유효한 JSON의 구조 일부만 생략한 경우 성공할 수 있다.

### 요청 오류 예시

```json
{"code":"INVALID_FIELD","message":"Invalid method"}
```

400은 INVALID_FIELD, INVALID_REQUEST 또는 REQUEST_REJECTED로 구분한다. 404와 422의 도메인 오류에는 REQUEST_REJECTED를 사용한다. 명세 밖 경로, 지원하지 않는 콘텐츠 타입, 컨테이너가 먼저 거부한 HTTP 메시지 등은 MVC까지 도달하면 code, message를 반환한다. 컨테이너가 먼저 거절하면 형식이 다를 수 있다. 등록 시 필드 중복, 숫자·불리언의 문자열 자동 변환, 제어 문자를 포함한 이름을 거부한다. 이름 길이는 공백 제거 전 Java String 길이로 검증한다. 등록 본문의 JSON 파서 제한은 문서 길이 8192, 문자열 길이 512, 중첩 4다.

## 설정과 이력 경로

- PUT /api/apis/{id} 전체 정의 교체, DELETE /api/apis/{id} 삭제 표시(204)
- GET /api/catalog 현재 모드와 허용 대상, GET /api/dashboard 전체 집계
- GET /api/executions 전체 이력, GET /api/executions/{id}/compare?with=다음ID 동일 API 비교
- 기존 실행 POST는 본문 생략을 유지한다. 선택적으로 기본 파라미터의 이번 실행 값만 덮어쓴다.

### 설정과 입력

`GET /api/catalog`의 `demo`는 테스트 서버 여부이고 `targets`는 별칭에서 URI로 가는 맵이다. 모의 주소는 서버 전용 이름이다. 문서 주소는 HTTPS만 허용하고 사용자 정보·포트·쿼리·fragment는 거절한다. 서버가 문서 주소를 가져오지 않는다.

`POST /api/apis`와 `PUT /api/apis/{id}` 공통 본문 예시다. PUT은 생략한 선택 항목을 지운다. 등록 응답은 201, 수정 응답은 200이고 같은 모델에 id가 붙는다. description은 제어문자를 제외한 최대 400자, documentationUrl은 최대 512자다.

```json
{
  "name":"지역 기상 관측", "method":"GET", "target":"stations",
  "description":"격리 시험 표본", "documentationUrl":"https://example.org/docs",
  "parameters":{"pageNo":1,"numOfRows":10,"type":"json"}
}
```

- pageNo는 1~10000, numOfRows는 1~100 정수다. type은 json 또는 xml이며 외부 쿼리에 _type으로 표기한다. 생략 또는 null이면 정의하지 않는다. 실행 본문은 예를 들어 `{"pageNo":2}`이다. 설정된 필드만 덮어쓰고 누락 또는 null은 기본값을 쓴다. 임의 키·문자열 숫자·소수·범위 이탈을 거부한다. 값은 서버 요청에 포함되고 저장되므로 공개 값만 사용한다. 형식을 요청해도 실제 응답 형식은 서버가 결정한다.
- API 삭제 후 목록에서 제외하고 상세·수정·실행·개별 API 이력은 404다. 전체 이력, 실행 단건과 비교는 유지한다. 단건 응답 헤더 X-Api-Active는 현재 정의의 활성 여부다. 동시 수정 충돌은 409 CONFLICT다.
- 이력 두 목록은 page, size 외에 sort를 받는다. desc는 ID 내림차순, asc는 오름차순, slow는 durationMs와 ID 내림차순이다. 배열 계약을 유지해 정확히 한 페이지가 꽉 차면 다음 페이지가 비어 있을 수 있다.
- `GET /api/dashboard`는 활성 정의 수 registered, 전체 calls, 성공 건수 succeeded, 실패 포함 평균 averageMs를 반환한다. 실행이 없으면 평균은 null이다. 기존 클라이언트와 자동화 검사 호환용이다. 화면에서는 사용하지 않는다.
- observation에 apiName, target, requestUrl, format(JSON, XML_LIKE, OTHER, INCOMPLETE)이 추가된다. 배열 노드의 length는 원래 배열 길이다. 구형 이력의 새 속성은 null이다. 민감 키는 field=null, type=MASKED로 대체하고 하위 구조를 버린다. 잘린 키·가려진 키는 비교에서 제외한다.
- `GET /api/executions/23/compare?with=24`는 before, after 두 건과 뒤에서 앞을 뺀 durationDeltaMs, bytesDelta, coverage, changes를 반환한다. 부분 수신 시 크기 차이는 null이다. 경로·종류(ADDED, REMOVED, TYPE)·전후 타입 집합을 표시한다. COMPLETE는 두 구조 모두 관찰, PARTIAL은 일부 관찰, UNAVAILABLE은 한쪽 이상 분석 불가다. 같은 실행이나 다른 API끼리는 400, 없는 실행은 404다.
- 앱 요청에는 서버가 발급한 X-Request-Id가 붙는다. 로컬 Host와 일치하지 않는 Origin 등은 403 LOCAL_ONLY다. 예상하지 못한 MVC 예외는 500 INTERNAL_ERROR로 감춘다. 저장 실패 후 자동 재시도하지 않는다.

## 통합판 보완

- 실행 이력 쓰기에서 Spring 데이터 접근 또는 트랜잭션 예외가 발생하면 500과 `EXECUTION_SAVE_FAILED`를 반환한다. 저장을 확인할 수 없다는 뜻이다. 서버는 전송을 되돌리거나 자동으로 재전송하지 않는다. 사용자도 먼저 이력을 확인한다. 예산 처리 등 다른 예외는 기존 일반 오류 계약을 따른다.
- `REMOVED`의 화면 표기는 **미관찰**이다. 경로가 보이지 않는 쪽의 구조가 잘렸으면 해당 부재를 차이로 단정하지 않는다. 배열 타입 집합도 같은 원칙을 쓴다. 양쪽에서 확인한 단일 경로의 직접적인 타입 변화는 유지한다. PARTIAL에서 changes가 비어 있어도 전체 구조 동일성을 보장하지 않는다.
- 기관 응답의 Retry-After는 200을 포함해 적용하고 여러 값 중 가장 긴 지시를 채택한다. 429 기본값은 60초다. 관측 경로를 재사용하면 해당 주소의 대기 정책이 적용된다.
- 기관 전송 횟수는 각 이력의 report.attempts 길이로 확인한다. 저장 실패 등으로 누락된 시도는 이 값에 포함되지 않는다. used는 해당 실행 당시 DB의 예약 누계다.

### 메뉴와 관측 설정에서 사용하는 필드

`GET /api/monitor` 응답에 주소별 일일 한도 `originLimit`이 포함된다. 경로의 `awaitingAutomatic`은 자동 실패 이력이 남은 상태에서 최신 수동 관측이 성공했고 자동 주기가 켜져 있을 때 참이다. `automaticFailureSince`는 최근 자동 실패가 시작된 시각이며 수동 성공과 부분 수신이 이 구간을 종료하지 않는다. 기존 `failureSince`는 수동을 포함한 연속 실패의 시작 시각이다.

`failureCheckPending`은 새 장애의 첫 연결 오류나 시간 초과를 곧 자동으로 다시 확인할 때 참이다. 메뉴 앱은 이 값이 참인 동안 실패 알림을 보류하므로 두 번째와 세 번째 재확인을 기다릴 때는 거짓이다. `failureRecheckAt`은 몇 번째든 다음 실패 재확인이 가능해지는 시각이고 남은 재확인이 없으면 null이다. 최신 결과가 재확인이면 `recheckedFromFailure`에 직전에 실패한 유형이 들어간다. 지연 재확인은 각각 `latencyCheckPending`과 `recheckedFromMs`를 쓴다.

## 장애 기록

두 요청 모두 저장된 기록만 읽으며 외부로 요청하지 않는다.

- `GET /api/monitor/incidents?days=7`은 진행 중이거나 기간 안에 끝난 장애를 최신순으로 최대 200건 반환한다. days는 1~90이다. 삭제한 서비스는 제외한다.
- `GET /api/monitor/incidents/{id}`는 `incident`와 그 사이의 `steps`를 반환한다. steps는 자동 재확인, 재시도, 기관 재점검, 수동 확인, 로컬 점검기 기록을 시간순으로 최대 200건 담는다. 없는 ID는 404다.

장애의 시작과 종료 기준은 운영 보고서와 같다. `openedRun`과 `closedRun`은 해당 관측 기록의 ID다. `failures`는 연속 실패 횟수이고, `interrupted`가 참이면 결과를 확인하지 못한 점검이 있어 지속 시간을 확정할 수 없다. `momentary`가 참이면 첫 번째 자동 재확인에서 정상 응답을 받은 순간 오류다. 두 번째나 세 번째 재확인에서 정상이 되면 실제로 이어진 장애로 보고 거짓이다. 이 기능을 적용하기 전의 장애는 모두 거짓이다.

`event`는 같은 원인으로 추정한 장애 묶음의 번호이며, 묶음에서 가장 먼저 시작한 장애의 `openedRun`이다. 혼자 난 장애는 자기 `openedRun`이다. `related`로 이어진 장애와, 같은 주소의 경로에서 5분 안에 같은 원인이나 연결 오류·시간 초과로 난 장애를 묶는다. 목록은 경로별 기록을 그대로 반환하고 장애 수를 셀 때만 묶는다. `GET /api/monitor`의 경로에도 진행 중인 장애의 `event`가 있다. 장애가 없거나 원인이 `HOST_SLEEP`이면 null이다.

`reason`은 기관 점검기 장애가 이어지는 동안 점검기가 저장한 [실패 이유](#실패-이유를-바로-표시하기-선택) 중 처음 확인한 값이다. 점검기가 복구되면 파일의 이유는 사라지므로 장애 기록에 남긴다. 저장된 이유가 없거나 V13 이전의 장애면 null이다. 브리핑은 묶인 장애의 이유가 모두 같을 때만 표시한다.

`cause`는 규칙으로 추정한 원인이며 확정된 원인이 아니다.

|값|판정 조건|
|---|---|
|HOST_SLEEP|외부 프로젝트의 연결 오류나 시간 초과이고, 그 장애의 모든 자동 실패가 서버가 멈춘 구간의 직전 1분이나 직후 30초 안에 있음. 다른 외부 프로젝트가 함께 실패해도 이 값을 먼저 쓴다. 이 목록에는 남지만 브리핑과 운영 보고서의 장애 수, 알림에서는 뺀다.|
|SHARED_NETWORK|전후 5분 안에 이름이 다른 외부 프로젝트도 연결 오류나 시간 초과로 실패. `related`에 이름을 남긴다.|
|SHARED_PROBE|전후 5분 안에 다른 기관 점검기도 비정상 상태를 반환. 점검 시각이 경로마다 달라서, 다른 기관의 장애가 이어지는 동안 한 시간 안에 한 첫 자동 점검이 비정상이어도 포함한다.|
|SOURCE_STATUS|한 기관 점검기만 비정상 상태를 반환|
|LOCAL_RUNTIME|로컬 주소의 연결 오류나 시간 초과|
|TARGET_SLOW, TARGET_UNREACHABLE|외부 프로젝트 하나만 시간 초과 또는 연결 오류|
|DEPENDENCY|상태 API가 응답했지만 정상 값이 아님|
|RATE_LIMITED, ACCESS_DENIED, ROUTE_CHANGED, SERVER_ERROR|각각 HTTP 429, 401·403, 3xx·404·410, 5xx|
|RESPONSE_FORMAT|JSON 또는 HTML 형식 오류|
|UNCLASSIFIED|위 조건에 해당하지 않음|

`resolution`은 종료된 장애에만 있다.

|값|의미|
|---|---|
|UNASSISTED|MAPI의 자동 복구 조치 없이 정상 응답을 확인했다. 사용자가 직접 고친 경우도 포함한다. HTTP 재시도와 자동 재확인은 다시 물어본 것이므로 여기에 속한다.|
|SOURCE_REFRESH|MAPI가 기관 재점검을 요청한 관측에서 정상 응답을 확인했다.|
|PROBE_RESTART|연결 오류나 시간 초과 중 로컬 점검기가 재시작되어 검증을 통과했고, 이후 자동 관측도 성공했다.|

## 지난 24시간 브리핑

`GET /api/monitor/briefing`은 저장된 기록만 읽어 지난 24시간을 요약한다. 현재 상태는 포함하지 않으므로 `GET /api/monitor`와 함께 사용한다.

- `incidents`는 운영 보고서와 같이 기간 안에 시작한 장애 수다. 같은 원인으로 묶인 장애는 한 건이며, 묶음의 첫 장애가 기간 전에 시작했다면 새 장애로 세지 않는다. `momentary`와 `unassisted`는 묶음의 모든 경로가 해당할 때만 센다. `unassisted`와 `momentary`는 그중 자동 복구 조치 없이 끝난 장애와 순간 오류의 수다. 이전에 시작해 기간 안에도 이어진 장애는 `carried`로 따로 센다. 원인이 `HOST_SLEEP`인 기록은 이 값들과 `events`에서 빼고, 기간 안에 시작한 수만 `asleep`에 적는다. 운영 보고서의 `asleep`도 같다.
- `events`는 함께 실패한 장애를 하나로 묶고 진행 중인 것을 먼저 보여 준다. 하나라도 끝나지 않았으면 `end`가 null이다. 묶음 안에서 종료 방식이 다르면 `resolution`은 `MIXED`다.
- `repairs`는 로컬 점검기 재시작과 자동 기관 재점검이다. `repaired`는 그중 검증까지 통과한 수다. 장애로 기록되기 전에 끝난 조치도 포함하므로 장애 수와 합이 맞지 않을 수 있다.
- `slow`는 정상 응답이지만 목표 시간을 넘긴 자동 관측을 경로별로 센다. 재시도한 관측은 제외한다.
- `gaps`는 어떤 경로도 자동으로 점검하지 않은 구간이다. 가장 짧은 관측 주기의 두 배인 `gapMinutes`분보다 길 때만 포함한다. 절전, MAPI 중지, 전체 일시중지를 구분하지 않는다.

## 로컬 기관 점검기 연결

기본 설치에는 외부 기관을 조회하는 점검기가 없다. 모니터와 신호등 안내는 독립적으로 동작한다. 아래는 로컬 점검기를 별도로 연결할 개발자와 코딩 에이전트를 위한 규격이다. 기존 점검기가 GET만 지원한다면 먼저 모의 응답으로 POST를 구현하고 검증한다. 실제 기관 요청에는 사용자의 설정과 API 사용 권한이 필요하다.

### 연결 전 확인

1. [MonitorCatalog](../src/main/java/io/github/zohijink/mapi/client/MonitorCatalog.java)의 허용 조건과 [접근 정책](SECURITY_POLICY.md#stepnav-로컬-갱신)을 확인한다. 점검기는 앱과 네트워크를 공유하고 루프백에만 바인딩한다. 포트를 호스트에 공개하지 않는다.
2. 기관별 포트는 정부24 18701, 복지로 중앙 18702, 복지로 지역 18703, 온통청년 18704로 고정한다. 예를 들어 정부24를 연결할 때는 기존 허용 목록을 유지하면서 아래 행을 `monitor.local`에 추가한다. 새 파일이라면 먼저 [기본 두 경로](../monitor.example)를 복사한다.

   ```text
   Local,HEALTH,auto,http://127.0.0.1:18701/api/health,127.0.0.1,3000,100
   ```

3. 두 요청을 모두 구현한 뒤 앱 컨테이너에 `MAPI_STEPNAV_RECHECK=true`, 점검기에 `STEPNAV_LOCAL_RECHECK=1`을 전달한다. 키는 점검기만 읽는 로컬 파일에 보관한다. 기본 Compose에는 이 설정이 없다. 키와 로컬 설정을 커밋하지 않는다.
4. 프로젝트에 해당 경로를 등록하고 최초 정상 관측으로 검증한다. [화면](../frontend/src/monitor/SourceRecovery.tsx)은 서버가 알려 준 대상 중 현재 관측이 `UNHEALTHY`인 경로만 재점검 후보로 삼는다.

### 점검기가 처리할 요청

- `GET /api/health`는 저장된 결과만 반환한다. HTTP 200과 JSON `{"status":"ok"}` 또는 `{"status":"down"}`으로 응답한다. 오래된 결과는 정상으로 간주하지 않는다.
- [MAPI 내부 요청](../src/main/java/io/github/zohijink/mapi/client/ExternalApiClient.java)은 본문 없는 `POST /internal/recheck`와 `X-Local-Recheck: 1`을 사용한다. 점검기는 현재 포트의 루프백 Host만 허용하고, Origin이나 본문이 있거나 기능이 꺼져 있으면 거절한다. 요청에서 외부 주소, 기관명, 키를 받지 않는다.
- 예약 조회와 수동 갱신은 기관별 잠금과 한 시간 간격을 공유한다. 잠금 안에서 마지막 조회 시각을 확인한다. 절전 복귀 시에도 실제 경과 시간을 다시 계산한다. 갱신 기한이 남았다면 저장된 결과와 원래 시각을 반환한다.
- 기관에 연결하지 못해 요청을 보내지 않은 시도는 조회로 치지 않는다. 이전 결과와 시각을 유지하고 한 시간을 기다리지 않고 다시 시도한다. 맥이 깨어난 직후에는 네트워크가 늦게 돌아오므로, 이 시도를 새 실패로 저장하면 한 시간 동안 비정상으로 남는다. 연결 실패가 이어지면 `NETWORK`로 저장하고 재시도 간격을 늘린다. 요청을 보낸 뒤 끊겼다면 기관이 받았을 수 있으므로 한 시간을 지킨다.
- HTTP 200 응답 예시는 아래와 같다. `refreshed`는 이번에 원본을 조회했는지, `checkedAt`은 원본을 조회한 시각이다. `reason`은 [SourceResult](../src/main/java/io/github/zohijink/mapi/monitor/SourceResult.java)의 허용값을 사용한다. 응답에 기관 원문, 키, 상세 예외를 포함하지 않는다.

```json
{"refreshed":false,"reason":"LIMIT","checkedAt":"2026-12-22T03:00:00Z"}
```

[Observer](../src/main/java/io/github/zohijink/mapi/monitor/Observer.java)는 최신 실패 ID를 잠금 안에서 확인하고, 위 응답을 받은 뒤 별도 GET으로 상태를 판정한다. 수동 결과를 저장해도 자동 예약 시각은 유지한다.

### 실패 이유를 바로 표시하기 (선택)

점검기가 `/watch/stepnav`에 마지막 조회 결과를 저장하면, MAPI는 재점검 없이 실패 이유를 안내한다. 파일 이름은 `gov24.json`, `central.json`, `local.json`, `youth.json`으로 고정한다. 수동으로만 점검하는 EAAI 점검기(18711–18715)는 `/watch/eaai`에 `customs.json`, `comtrade.json`, `ksure.json`, `recommend.json`, `product.json`을 같은 형식으로 저장한다. 내용은 조회 시각(epoch 초), 성공 여부, 소요 시간(ms), 이유 순서다.

```json
[1798018071.16, false, 0, "CONFIG"]
```

- [ProbeWatch](../src/main/java/io/github/zohijink/mapi/monitor/ProbeWatch.java)는 65분(EAAI는 24시간) 안에 저장된 실패 중 허용된 이유만 읽는다. 심볼릭 링크, 8 KiB를 넘는 파일, 형식이 다른 파일은 무시한다. 파일이 없어도 관측은 그대로 동작한다.
- `GET /api/monitor`의 `sourceFaults`가 주소별 이유를 반환한다. 이유는 화면 안내에만 사용하며 정상·실패 판정을 바꾸지 않는다.
- `CONFIG`는 점검기가 설정 파일이나 키를 찾지 못해 기관에 요청을 보내지 않았다는 뜻으로만 사용한다. 이때 화면은 재점검 버튼 대신 확인할 파일을 안내한다. 수동 경로는 고친 뒤 확인할 수 있도록 점검 버튼을 남긴다.
- `HTTP`는 기관이나 공공데이터포털이 오류로 응답했다는 뜻으로만 사용한다. 인증 거부는 `AUTH`, 호출 제한은 `LIMIT`이다. 화면은 `HTTP`일 때만 기관 장애로 보고 브리핑 맨 위에 이름을 표시한다. 연결 실패(`NETWORK`)는 내 인터넷 문제일 수 있어 기관 장애로 분류하지 않는다.

### 외부 요청 없이 검증

- `./gradlew test --tests '*MonitorTests.recheck*'`로 비활성 경로 거부, 오래된 실패 ID 거부, 독립된 GET과 예약 보존을 확인한다.
- `python3 scripts/check-monitor.py`로 [모의 화면](../frontend/guidance.e2e.mjs)을 확인한다. 창을 열 때 POST는 0건이어야 한다. 세 곳을 선택했을 때 정상 응답, 호출 제한, 최신 기록 변경이 각각 구분되어야 한다.
- 별도 점검기에서는 가짜 시계와 모의 기관 응답으로 동시 요청 두 건, 절전 복귀, 깨어난 직후의 연결 실패, 호출 제한을 시험한다. 같은 기관에는 한 시간 안에 중복 요청이 나가지 않아야 한다.
