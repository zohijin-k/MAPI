import { Selection } from "../Selection";
import { useViewState } from "../navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon, RecordRow, RecordDrawer, RecordPager } from "../Records";
import { type Diff, useData, time } from "../model";
import { PageHeader, useCapacity, Wait } from "../shared";
import { Tree } from "../Explorer";
import { NextStep } from "./NextStep";
import { categories } from "./guidance";
import type { Data, Detail, Run } from "./types";
import {
  Dot,
  Empty,
  StatusTabs,
  errors,
  find,
  kinds,
  outcome,
  projects,
  result,
  targets,
} from "./shared";

const periods: Record<string, string> = {
  1: "최근 24시간",
  7: "최근 7일",
  30: "최근 30일",
  0: "전체 기간",
};
const results = {
  all: "전체",
  success: "성공",
  failure: "실패",
  unknown: "미확인",
};
export function History({
  d,
  service,
  endpoint,
  loadAlert,
}: {
  d: Data;
  service: string;
  endpoint: string;
  loadAlert: ReactNode;
}) {
  // Keep deleted services in d for historical rows and comparison links only.
  const filterServices = d.services.filter((s) => s.state !== "DELETED");
  // Freeze the highest recorded ID across pages, even while the scheduler runs.
  const latestId = () =>
    targets(d.services).reduce(
      (id, { e }) => Math.max(id, e.latest?.id ?? 0),
      0,
    );
  const scope = "observations:" + service + "/" + endpoint;
  const [snapshot, freeze] = useState(() => ({
    maxId: latestId(),
    asOf: Date.now(),
  }));
  const [query, set] = useViewState(scope + ":filters", () => ({
    project: String(
      d.services.find((s) => s.id === Number(service))?.project.projectId ?? "",
    ),
    environment: "",
    type: "",
    endpoint,
    result: "all",
    period: "1",
    start: "",
    end: "",
    ascending: "false",
  }));
  const [slot, capacity, measured] = useCapacity(30);
  const [offset, move] = useViewState(scope + ":offset", 0);
  const [picked, pick] = useState<Run[]>([]);
  const [comparing, compare] = useState(false);
  const compareButton = useRef<HTMLButtonElement>(null);
  function cancelComparison() {
    compare(false);
    pick([]);
    compareButton.current?.focus();
  }
  const [record, openRecord] = useState<Run>();
  useEffect(() => {
    if (!comparing || record) return;
    function cancel(ev: KeyboardEvent) {
      if (ev.key === "Escape" && !document.querySelector(":popover-open"))
        cancelComparison();
    }
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [comparing, record]);
  const page = Math.floor(offset / capacity);
  function change(patch: Partial<typeof query>) {
    freeze({ maxId: latestId(), asOf: Date.now() });
    set({ ...query, ...patch });
    openRecord(undefined);
    pick([]);
    move(0);
  }
  // A selected service can disappear during a background refresh.
  if (
    (query.project &&
      !filterServices.some(
        (s) => s.project.projectId === Number(query.project),
      )) ||
    (query.endpoint &&
      !filterServices.some((s) =>
        s.endpoints.some((e) => e.id === Number(query.endpoint)),
      ))
  ) {
    change({ project: "", endpoint: "", environment: "", type: "" });
  }
  const params = new URLSearchParams({
    result: query.result,
    ascending: query.ascending,
    maxId: String(snapshot.maxId),
    withTotal: "true",
    size: String(capacity),
    page: String(page),
  });
  if (query.project) params.set("project", query.project);
  if (query.type) params.set(query.type in kinds ? "kind" : "type", query.type);
  if (query.environment) params.set("environment", query.environment);
  if (query.endpoint) params.set("endpoint", query.endpoint);
  if (Number(query.period) > 0)
    params.set(
      "from",
      new Date(snapshot.asOf - Number(query.period) * 86400000).toISOString(),
    );
  if (query.start) params.set("from", query.start + "T00:00:00+09:00");
  if (query.end)
    params.set(
      "until",
      new Date(
        Date.parse(query.end + "T00:00:00+09:00") + 86400000,
      ).toISOString(),
    );
  const {
    data: resultPage,
    previous,
    error,
  } = useData<{ items: Run[]; total: number }>(
    "monitor/history?" + params,
    measured,
  );
  const data = resultPage ?? previous;
  const pending = !!previous;
  const pages = Math.ceil((data?.total ?? 0) / capacity);
  const inProject = filterServices.filter(
    (s) => !query.project || s.project.projectId === Number(query.project),
  );
  const available = targets(inProject);
  const es = available.filter(
    ({ s, e }) =>
      (!query.environment || s.project.environment === query.environment) &&
      (!query.type ||
        e.observationType === query.type ||
        e.kind === query.type),
  );
  const types = categories.filter((c) =>
    available.some(
      ({ s, e }) =>
        e.kind === c.kind &&
        (!query.environment || s.project.environment === query.environment),
    ),
  );
  const selected = es.find(({ e }) => e.id === Number(query.endpoint));
  const ids = picked.map((r) => r.id).sort((a, b) => a - b);
  const chips = [
    { label: "환경", value: query.environment, clear: { environment: "" } },
    {
      label: "유형",
      value: kinds[query.type] ?? query.type,
      clear: { type: "" },
    },
    {
      label: "경로",
      value: selected && selected.s.project.name + " " + selected.e.path,
      clear: { endpoint: "" },
    },
    {
      label: "결과",
      value: query.result === "change" && "구조·범위 변화",
      clear: { result: "all" },
    },
  ].filter((c) => c.value);
  const clearDetails = {
    environment: "",
    type: "",
    endpoint: "",
    ...(query.result === "change" ? { result: "all" } : {}),
  };
  const custom = query.start || query.end;
  return (
    <>
      <PageHeader title="모니터" navigation={<StatusTabs history />}>
        <button
          ref={compareButton}
          aria-pressed={comparing}
          onClick={() => {
            if (comparing) cancelComparison();
            else {
              openRecord(undefined);
              compare(true);
            }
          }}
        >
          {comparing ? "비교 취소" : "기록 비교"}
        </button>
      </PageHeader>
      {loadAlert}
      <div className="historyTools">
        <label className="projectChoice">
          <span>프로젝트</span>
          <select
            aria-label="프로젝트"
            value={query.project}
            onChange={(e) =>
              change({
                project: e.target.value,
                type: "",
                environment: "",
                endpoint: "",
              })
            }
          >
            <option value="">전체</option>
            {projects(filterServices).map(([s]) => (
              <option key={s.id} value={s.project.projectId}>
                {s.project.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="periodChoice"
          popoverTarget="historyPeriod"
          aria-label={"기간 " + (custom ? "직접 지정" : periods[query.period])}
        >
          <Icon name="calendar" />
          <span>기간</span>
          {custom ? "직접 지정" : periods[query.period]}
          <Icon name="down" />
        </button>
        <div
          className="historyPopup periodPopup"
          id="historyPeriod"
          popover="auto"
          aria-label="조회 기간"
        >
          {Object.entries(periods).map(([v, label]) => (
            <button
              key={v}
              aria-pressed={!custom && query.period === v}
              popoverTarget="historyPeriod"
              popoverTargetAction="hide"
              onClick={() => change({ period: v, start: "", end: "" })}
            >
              {label}
            </button>
          ))}
          <label>
            시작일
            <input
              type="date"
              value={query.start}
              max={query.end}
              onChange={(e) => change({ period: "0", start: e.target.value })}
            />
          </label>
          <label>
            종료일
            <input
              type="date"
              value={query.end}
              min={query.start}
              onChange={(e) => change({ period: "0", end: e.target.value })}
            />
          </label>
        </div>
        <div className="resultChoices" role="group" aria-label="결과">
          {Object.entries(results).map(([v, label]) => (
            <button
              key={v}
              aria-pressed={query.result === v}
              onClick={() => change({ result: v })}
            >
              {label}
            </button>
          ))}
        </div>
        <button className="filterToggle" popoverTarget="historyFilters">
          <Icon name="filter" />
          필터{chips.length > 0 && <span>{chips.length}</span>}
        </button>
        <div
          className="historyPopup opFilters"
          id="historyFilters"
          popover="auto"
          aria-label="상세 필터"
        >
          <label>
            실행 환경
            <select
              value={query.environment}
              onChange={(e) =>
                change({ environment: e.target.value, endpoint: "" })
              }
            >
              <option value="">전체</option>
              {[...new Set(inProject.map((s) => s.project.environment))].map(
                (env) => (
                  <option key={env}>{env}</option>
                ),
              )}
            </select>
          </label>
          <label>
            관측 유형
            <select
              value={query.type}
              onChange={(e) => change({ type: e.target.value, endpoint: "" })}
            >
              <option value="">전체</option>
              {[...new Set(available.map(({ e }) => e.observationType))].map(
                (type) => (
                  <option key={type}>{type}</option>
                ),
              )}
              <optgroup label="세부 유형">
                {[...new Set(available.map(({ e }) => e.kind))].map((kind) => (
                  <option key={kind} value={kind}>
                    {kinds[kind]}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <label>
            엔드포인트
            <select
              className="endpointFilter"
              title={selected && selected.s.project.origin + selected.e.path}
              value={query.endpoint}
              onChange={(e) => change({ endpoint: e.target.value })}
            >
              <option value="">전체</option>
              {es.map(
                ({
                  s: {
                    project: { name, environment, origin },
                  },
                  e: { id, path },
                }) => (
                  <option
                    key={id}
                    value={id}
                    aria-label={
                      name + " · " + environment + " " + origin + path
                    }
                  >
                    <span data-environment={environment}>{name}</span>{" "}
                    <span data-origin={origin}>{path}</span>
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="changeOnly">
            <input
              type="checkbox"
              checked={query.result === "change"}
              onChange={(e) =>
                change({ result: e.target.checked ? "change" : "all" })
              }
            />
            구조·범위 변화만
          </label>
        </div>
      </div>
      {(chips.length > 0 || custom) && (
        <div className="historyChips">
          <div>
            {custom && (
              <button
                onClick={() => change({ start: "", end: "" })}
                aria-label="날짜 조건 삭제"
              >
                <span>
                  {query.start || "처음"} ~ {query.end || "현재"}
                </span>
                <Icon name="close" />
              </button>
            )}
            {chips.map(({ label, value, clear }) => (
              <button
                key={label}
                onClick={() => change(clear)}
                aria-label={label + " 조건 삭제"}
                title={label + ": " + value}
              >
                <span>
                  {label}: {value}
                </span>
                <Icon name="close" />
              </button>
            ))}
          </div>
          <button
            className="clearChips"
            onClick={() => change({ ...clearDetails, start: "", end: "" })}
          >
            모두 지우기
          </button>
        </div>
      )}
      <div className="historyRows" ref={slot} aria-busy={!resultPage && !error}>
        <div className="opList">
          {comparing ? (
            <div className="historyListHead compareHint" role="status">
              <span>
                {ids.length} / 2 ·{" "}
                {ids.length === 0
                  ? "같은 경로의 기록 두 건을 선택하세요"
                  : ids.length === 1
                    ? "같은 경로만 선택할 수 있습니다"
                    : "선택 완료"}
              </span>
              {ids.length === 2 && (
                <a
                  className="button primary"
                  href={"#difference/" + ids.join("/")}
                >
                  두 실행 비교
                </a>
              )}
            </div>
          ) : (
            <div className="historyListHead">
              <div
                className="recordKinds"
                role="group"
                aria-label="관측 기록 유형"
              >
                {[{ kind: "", title: "전체" }, ...types].map(
                  ({ kind, title }) => (
                    <button
                      key={kind}
                      aria-pressed={query.type === kind}
                      onClick={() => {
                        if (query.type !== kind)
                          change({ type: kind, endpoint: "" });
                      }}
                    >
                      {title}
                    </button>
                  ),
                )}
                <Selection />
              </div>
              <span aria-live="polite">
                결과 {data ? data.total.toLocaleString("ko-KR") : "—"}건
              </span>
              <select
                aria-label="정렬"
                value={query.ascending}
                onChange={(e) => change({ ascending: e.target.value })}
              >
                <option value="false">최신순</option>
                <option value="true">과거순</option>
              </select>
            </div>
          )}
          {!data ? (
            <Wait error={error} />
          ) : !data.items.length ? (
            <Empty>
              조건에 맞는 관측이 없습니다.{" "}
              <button
                className="plain"
                onClick={() =>
                  change({
                    ...clearDetails,
                    project: "",
                    result: "all",
                    period: "0",
                    start: "",
                    end: "",
                  })
                }
              >
                전체 기록 보기
              </button>
            </Empty>
          ) : (
            data.items.map((r, index) => {
              const { service: s, endpoint: e } = find(d, r),
                checked = ids.includes(r.id);
              return (
                <RecordRow
                  pending={pending}
                  key={r.id}
                  id={r.id}
                  selectable={comparing}
                  checked={checked}
                  locked={
                    r.runState === "UNKNOWN" ||
                    (!checked &&
                      (picked.length === 2 ||
                        (!!picked.length && picked[0].endpoint !== r.endpoint)))
                  }
                  onToggle={() =>
                    pick(
                      checked
                        ? picked.filter((x) => x.id !== r.id)
                        : [...picked, r],
                    )
                  }
                  href={"#observation/" + r.id}
                  current={record?.id === r.id}
                  open={() => {
                    move(page * capacity + index);
                    openRecord(r);
                  }}
                >
                  <div className="runIdentity">
                    <span
                      title={s.project.name + " · " + s.project.environment}
                    >
                      <b>{s.project.name}</b>
                      <small> · {s.project.environment}</small>
                    </span>
                    <code title={e.path}>{e.path}</code>
                  </div>
                  <Dot text={result(r)} />
                  <div className="runSummary">
                    <span title={outcome(r)}>{outcome(r)}</span>
                    <p>
                      {e.kind === "JSON" ? "배포 · 공개 데이터" : kinds[e.kind]}{" "}
                      · {r.automatic ? "자동" : "수동"}
                    </p>
                  </div>
                  <time>{time(r.at)}</time>
                </RecordRow>
              );
            })
          )}
        </div>
      </div>
      {record && (
        <RecordPanel
          key={record.id}
          d={d}
          run={record}
          dismiss={() => openRecord(undefined)}
        />
      )}
      <nav className="historyPages" aria-label="관측 기록 페이지">
        {pages > 0 && (
          <RecordPager
            page={page}
            pages={pages}
            go={(n) => {
              openRecord(undefined);
              move(n * capacity);
            }}
          />
        )}
      </nav>
    </>
  );
}
function RecordPanel({
  d,
  run: r,
  dismiss,
}: {
  d: Data;
  run: Run;
  dismiss: () => void;
}) {
  const { service: s, endpoint: e } = find(d, r);
  const category = categories.find((c) => c.kind === e.kind);
  const web = e.kind === "WEB";
  const [tab, choose] = useState("개요");

  const detail = useData<Detail>(
    "monitor/history/" + r.id,
    tab === "응답 구조",
  );
  const comparison = useData<{ diff: Diff }>(
    "monitor/history/" + r.previous + "/compare?with=" + r.id,
    tab === "변경 사항" && !!r.previous,
  );
  return (
    <RecordDrawer
      label="관측 상세"
      title={s.project.name}
      dismiss={dismiss}
      status={r.status}
      ms={r.runState === "UNKNOWN" ? null : r.ms}
      subtitle={
        <>
          {s.project.environment} · {category?.title} ·{" "}
          <code title={s.project.origin + e.path}>GET {e.path}</code>
        </>
      }
    >
      {r.runState === "UNKNOWN" ? (
        <Gap r={r} />
      ) : (
        !web && (
          <div className="recordKinds" role="group" aria-label="상세 항목">
            {["개요", "응답 구조", ...(r.previous ? ["변경 사항"] : [])].map(
              (t) => (
                <button
                  key={t}
                  aria-pressed={tab === t}
                  onClick={() => choose(t)}
                >
                  {t}
                </button>
              ),
            )}
            <Selection />
          </div>
        )
      )}
      {r.runState !== "UNKNOWN" && (
        <div className="recordBody" key={tab}>
          {tab === "개요" ? (
            <>
              {r.failure && (
                <p className="opError">
                  {r.failure === "HTTP_ERROR" && r.status
                    ? r.status + " · "
                    : ""}
                  {errors[r.failure] || r.failure}
                </p>
              )}
              <a className="link" href={"#observation/" + r.id}>
                최신 상태와 조치 보기
              </a>
              <dl>
                <dt>관측 결과</dt>
                <dd>
                  <Dot text={result(r)} />
                </dd>
                <dt>관측 유형</dt>
                <dd>{category?.title}</dd>
                <dt>환경</dt>
                <dd>{s.project.environment}</dd>
                <dt>관측 시각</dt>
                <dd>{time(r.at)} KST</dd>
                <dt>실행 방식</dt>
                <dd>{r.automatic ? "자동" : "수동"} 관측</dd>
                {category && (
                  <>
                    <dt>목표 응답 시간</dt>
                    <dd>{category.goal} ms</dd>
                  </>
                )}
                <dt>수신 크기</dt>
                <dd>
                  {r.bytes.toLocaleString()} B{!r.complete && " (부분 수신)"}
                </dd>
                {r.attempts > 1 && (
                  <>
                    <dt>시도 횟수</dt>
                    <dd>
                      {r.attempts}회 · 첫 응답 {r.firstStatus ?? "없음"}
                    </dd>
                  </>
                )}
                {r.nextDue && (
                  <>
                    <dt>실행 당시 다음 예정</dt>
                    <dd>{time(r.nextDue)} KST</dd>
                  </>
                )}
              </dl>
            </>
          ) : tab === "응답 구조" ? (
            detail.data ? (
              <StoredShape shape={detail.data.shape} />
            ) : (
              <Wait error={detail.error} />
            )
          ) : comparison.data ? (
            <Changes diff={comparison.data.diff} />
          ) : (
            <Wait error={comparison.error} />
          )}
        </div>
      )}
      {r.previous && (
        <footer>
          <a className="button" href={"#difference/" + r.previous + "/" + r.id}>
            이전 {r.failure ? "실패" : "성공"} 관측과 비교
          </a>
        </footer>
      )}
    </RecordDrawer>
  );
}
function Changes({ diff }: { diff: Diff }) {
  return (
    <>
      {diff.coverage === "UNAVAILABLE" ? (
        <Empty>
          구조 미확인 · 분석 가능한 동일 경로의 성공끼리 또는 오류끼리
          비교하세요.
        </Empty>
      ) : (
        <>
          {diff.coverage === "PARTIAL" && (
            <p>부분 분석 · 확인 가능한 경로만 비교합니다.</p>
          )}
          <div className="opList">
            {diff.changes.length === 0 ? (
              <Empty>분석 범위 내에서 관찰한 변화가 없습니다.</Empty>
            ) : (
              diff.changes.map((c) => (
                <div className="changeLink" key={c.path}>
                  <code>{c.path}</code>
                  <b>
                    {c.kind === "TYPE"
                      ? "타입 변경"
                      : c.kind === "ADDED"
                        ? "추가 관찰"
                        : "미관찰"}
                  </b>
                  <span>
                    {c.before.join(", ") || "—"} → {c.after.join(", ") || "—"}
                  </span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </>
  );
}
function StoredShape({ shape }: { shape: Detail["shape"] }) {
  return (
    <>
      {shape ? (
        <>
          {shape.truncated && (
            <p>부분 분석 · 허용 목록 또는 분석 한도 밖의 필드가 있습니다.</p>
          )}
          <div className="opTree">
            <Tree nodes={shape.nodes} />
          </div>
        </>
      ) : (
        <Empty>구조를 확인할 수 없습니다.</Empty>
      )}
    </>
  );
}
function Gap({ r }: { r: Run }) {
  return (
    <div className="recordBody">
      <h3>결과 미확인</h3>
      <p>
        실행 권한이 만료될 때까지 결과가 저장되지 않았어요. 서버가 요청을 받았을
        수 있어 한도를 돌려주거나 즉시 재전송하지 않았어요.
      </p>
      <dl>
        <dt>실행 번호</dt>
        <dd>
          #{r.id} · {r.automatic ? "자동" : "수동"}
        </dd>
        <dt>예약 시각</dt>
        <dd>{time(r.reservedAt ?? r.at)} KST</dd>
        <dt>권한 만료</dt>
        <dd>{r.leaseUntil ? time(r.leaseUntil) + " KST" : "—"}</dd>
        <dt>마지막 정상 응답</dt>
        <dd>
          {r.lastConfirmedAt ? time(r.lastConfirmedAt) + " KST" : "기록 없음"}
        </dd>
        <dt>재시도 예약</dt>
        <dd>{r.attempts - 1}회</dd>
      </dl>
    </div>
  );
}
function Facts({ r }: { r: Run }) {
  if (r.runState === "UNKNOWN") return <Gap r={r} />;
  return (
    <div className="facts">
      <div className="opLine">
        <Dot text={result(r)} />
        <b>{r.status ? "HTTP " + r.status : "응답 없음"}</b>
        {r.ms} ms · {r.bytes.toLocaleString()} B{!r.complete && " (불완전)"}
      </div>
      <p>
        {time(r.at)} KST · {r.automatic ? "자동" : "수동"} · {r.attempts}회 시도{" "}
        {r.attempts === 2 && "(첫 응답 " + r.firstStatus + ")"}
      </p>
      {r.nextDue && <p>실행 당시 다음 예정 {time(r.nextDue)} KST</p>}
      {r.failure && (
        <p className="opError">
          {r.failure} · {errors[r.failure]}
        </p>
      )}
    </div>
  );
}
export function Explorer({
  d,
  id,
  other,
  loadFailed,
  reload,
}: {
  loadFailed: boolean;
  reload: () => void;
  d: Data;
  id: string;
  other: string;
}) {
  const { data, error } = useData<
    Detail | { before: Detail; after: Detail; diff: Diff }
  >("monitor/history/" + id + (other ? "/compare?with=" + other : ""));
  if (!data) return <Wait error={error} />;
  const a = "before" in data ? data.before : data,
    r = a.run,
    { endpoint: e, service: s } = find(d, r);
  return (
    <>
      <a className="opBack" href={"#observations/" + s.id + "/" + e.id}>
        ‹ 경로별 관측 기록
      </a>
      <PageHeader
        title={
          other
            ? "두 실행 비교"
            : e.kind === "WEB"
              ? "배포 접근 상태"
              : "응답 분석"
        }
        sub={
          s.project.name + " · " + s.project.environment + " · " + kinds[e.kind]
        }
      />
      <code>
        GET {s.project.origin}
        {e.path}
      </code>
      {!other && !loadFailed && (
        <NextStep key={e.id} d={d} s={s} e={e} record={r} reload={reload} />
      )}
      {r.runState === "UNKNOWN" ? (
        <Gap r={r} />
      ) : e.kind === "WEB" ? (
        <>
          <div className="opPair">
            {[a, ...("diff" in data ? [data.after] : [])].map((x) => (
              <a key={x.run.id} href={"#observation/" + x.run.id}>
                <Facts r={x.run} />
              </a>
            ))}
          </div>
          <p>
            해당 주소의 HTML 접근 여부만 확인합니다. 빌드 결과나 백엔드 동작은
            확인하지 않습니다.
          </p>
        </>
      ) : "diff" in data ? (
        <>
          <div className="opPair">
            {[a, data.after].map((x) => (
              <a key={x.run.id} href={"#observation/" + x.run.id}>
                <Facts r={x.run} />
                <p>
                  {x.shape
                    ? x.shape.truncated
                      ? "부분 분석"
                      : "전체 분석"
                    : "구조 미확인"}
                </p>
              </a>
            ))}
          </div>
          <h2>구조 차이</h2>
          <Changes diff={data.diff} />
        </>
      ) : (
        <>
          <Facts r={r} />
          <div className="opSplit">
            <h2>응답 구조</h2>
            {r.previous && (
              <a
                className="button"
                href={"#difference/" + r.previous + "/" + r.id}
              >
                이전 {r.failure ? "오류" : "성공"} 응답과 비교
              </a>
            )}
          </div>
          <StoredShape shape={a.shape} />
        </>
      )}
    </>
  );
}
