# MAPI 2.1 시스템 구조

![프로젝트별 관측과 API 테스트의 처리 흐름](architecture.svg)

React 19와 TypeScript 화면을 Vite로 빌드해 Java 21·Spring Boot 4.2 JAR에 포함한다. PostgreSQL 17에서 운영용 JDBC와 API 테스트용 JPA를 함께 사용한다.

## 프로젝트와 관측 단위

```text
monitor_project
  └─ environment                          같은 프로젝트 안에서 묶는 실행 환경
       └─ monitored_service               기본 주소, 활성 상태, 자동 허용 스위치
            ├─ Deployment · WEB           HTML 접근
            ├─ Deployment · JSON          공개 데이터 파일
            └─ API · HEALTH / API_JSON    상태 확인 또는 JSON 응답
                 각 경로 → observation → previous_id
```

각 대상은 monitored_endpoint 한 행이다. 환경별로 주소가 여러 개일 수 있고 경로는 0개 이상이다. 프로젝트와 주소 ID를 구별해 웹과 API가 다른 호스트에 있어도 함께 조회한다. 유형은 kind에서 생성하며 환경 이름이나 URL 모양으로 판정하지 않는다. 경로의 환경과 주소는 UI에서 수정하지 않는다.

프로젝트 관리 목록은 projectId로 주소들을 묶어 관측 종류와 자동 설정 수를 계산한다. Registry는 프로젝트 이름과 저장소를 수정할 때 프로젝트와 소속 주소의 공통 정보를 한 트랜잭션에서 갱신한다. 주소별 유형과 설명, 경로, 관측 ID는 유지한다. 개별 자동 관측을 켤 때 주소와 경로를 잠그고, 중지된 다른 경로가 함께 켜지는 전환은 거부한다.

[Flyway V5](../src/main/resources/db/migration/V5__project_observations.sql)는 기존 서비스와 경로 ID를 유지하고 같은 저장소에서 이름이 정확히 대응하는 단일 웹·API 쌍을 연결한다. [V6](../src/main/resources/db/migration/V6__endpoint_policy.sql)는 당일 전송을 합산하고 상태 계약이 없는 JSON API를 구분한다. monitor_history 뷰가 실행 결과와 소속 정보를 결합한다. 환경 분류 정정은 기존 동일 주소의 조회에도 반영된다. [저장 상세](DATABASE_DESIGN.md)

[V7](../src/main/resources/db/migration/V7__project_removal.sql)은 프로젝트 삭제를 위해 주소에 DELETED 상태를 추가한다. Registry가 프로젝트를 잠그고 모든 주소의 예약 해제와 상태 전환을 한 트랜잭션에서 처리한다. 기본 조회와 최근 변화, API 테스트 허용 목록은 삭제된 주소를 제외한다. 관측 이력에서는 원래 ID로 조회·비교할 수 있다. 활성·중지·보관 주소에만 환경과 주소의 고유 제약을 적용한다. 같은 경로를 다시 등록하면 당일 차감된 예산을 유지한다.

## 한 번의 관측

1. RequestFilter가 로컬 요청을 확인한다. MonitorController의 수동 요청과 Spring Scheduler가 Observer.check로 합류한다. 예약 실행은 매 주기 기한이 된 대상 중 하나만 처리한다.
2. 3개 슬롯, 주소·경로 행 잠금, monitor_control의 전체 중지, 정책과 CallBudget 임대를 확인한다. 경로와 주소의 예산 차감 및 다음 기한 갱신을 함께 커밋한다. HTTP 대기 중에는 DB 잠금을 풀어 둔다.
3. MonitorCatalog의 제한 시간별 클라이언트가 고정 IP, HTTPS 검증과 본문 상한을 적용한다. 자동 재시도는 별도로 예약한다. WEB은 HTML 접근만 확인하며 JSON은 ResponseAnalyzer로 값과 임의 키를 제거한다.
4. 임대 해제, 호출 제한, 수동 성공 표시, 다음 예정 시각과 성공·실패 이력을 한 트랜잭션에서 저장한다. ResponseComparison은 같은 경로, 같은 성공 여부에서 이전 표본을 선택한다. 외부 전송과 DB 저장 사이에서 프로세스가 종료되면 미기록 구간이 남는다.
5. 모니터는 현재 상태(`#overview`)와 관측 기록(`#observations`)을 탭으로 묶는다. 행을 선택하면 목록의 요약 정보를 상세 패널에 표시한다. 웹 접근 기록은 구조 분석을 생략한다. API와 공개 데이터의 응답 구조 및 변경 사항 탭은 선택할 때 저장된 상세·비교 결과를 조회한다. 기존 프로젝트별·경로별 기록 링크와 비교 주소도 유지한다. 모니터 조회는 반복 읽기 트랜잭션에서 경로별 최근 결과와 최근 오류, 현재 연속 실패 시작 시각, 주소 제한과 최근 변화 5건을 가져온다. 실패 중인 경로는 observation에서 마지막 성공 또는 과거 본문 상한 초과 이후의 첫 기록을 조회한다. 모니터는 30초마다 갱신하는 이 응답으로 관측 종류별 대표 경로를 고른 뒤 전체 프로젝트를 정렬하고 화면 크기에 맞춰 페이지를 나눈다. 관측 기록은 ResizeObserver로 필터와 페이지 버튼 사이의 높이를 측정해 화면에 들어가는 행 수(1~30건)를 정한다. 프로젝트·기간·결과는 항상 표시한다. 상세 필터는 목록을 밀어내지 않는 팝오버로 열고, 선택 조건이 추가되면 목록 높이를 다시 측정한다. 기본 기간은 최근 24시간이며 직접 입력한 날짜는 한국 시간 기준으로 계산한다. 화면은 withTotal=true로 현재 페이지와 필터에 맞는 전체 건수를 같은 읽기 트랜잭션에서 받아 총 페이지 수를 계산한다. 기존 배열 응답에는 다음 페이지 판정용 1건을 유지한다. 페이지 이동 중에는 관측 ID 상한을 고정해 새 기록이 추가돼도 조회 순서가 밀리지 않게 한다. 조회는 외부 전송을 유발하지 않는다.

## API 테스트와 운영 관측의 경계

Workspace의 테스트·등록 API·테스트 기록은 공통 PageHeader를 사용한다. 모니터와 테스트 기록은 RecordRow, RecordPager, RecordDrawer를 공유한다. 요청 편집 상태와 응답 미리보기는 현재 화면에서만 유지한다.

- ApiController와 ExecutionService는 기존 api_definition과 api_execution을 사용한다. 실행에는 등록 ID가 필요하다. 응답 원문은 저장하지 않고 요청한 경우에만 ResponseAnalyzer가 필드와 값을 제한한 미리보기를 만든다. 검색은 JPA 조건과 페이지 단위로 수행한다. 테스트 정의와 실행 테이블의 구조는 유지한다.
- 기존 TargetCatalog·기관 어댑터 외에 Observer가 검증한 경로의 별칭을 허용한다. 선택 시점과 전송 직전 모두 정책을 확인하고 경로·주소별 예산과 임대를 공유한다. 테스트의 성공·실패는 관측의 검증 상태, 다음 시각, 최근 결과와 이력을 바꾸지 않는다.

 모의 기관과 임시 DB는 테스트 클래스패스에만 존재한다. [HTTP 계약](API_SPEC.md) · [호출 정책](MONITORING_POLICY.md)
