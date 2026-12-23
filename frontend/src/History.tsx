import { Selection } from "./Selection";
import { useViewState } from "./navigation";
import { useState } from "react";
import {
  type Api,
  type Run,
  type Diff,
  time,
  name,
  size,
  useData,
} from "./model";
import { Empty, Pager, Status, Title, Wait, useCapacity } from "./shared";
import { RecordDrawer, RecordRow, RecordPager } from "./Records";
import { Failure, Structure, Headers } from "./Response";
import { ProviderPanel } from "./ProviderPanel";

function ExecutionPanel({ id, close }: { id: number; close: () => void }) {
  const { data: r, error } = useData<Run>("executions/" + id);
  const [tab, select] = useState("개요");
  if (!r) return <Wait error={error} />;
  const o = r.observation;
  return (
    <RecordDrawer
      label="테스트 상세"
      dismiss={close}
      status={r.externalStatus}
      ms={r.durationMs}
      title={name(r)}
      subtitle={
        <code>
          {r.method} {o.requestUrl || "경로 미기록"}
        </code>
      }
    >
      <div className="recordKinds" role="group" aria-label="상세 항목">
        {["개요", "헤더", "구조", ...(o.report ? ["기관 정보"] : [])].map(
          (t) => (
            <button key={t} aria-pressed={t === tab} onClick={() => select(t)}>
              {t}
            </button>
          ),
        )}
        <Selection />
      </div>
      <div className="recordBody">
        {tab === "개요" ? (
          <>
            <Failure run={r} />
            <dl>
              <dt>테스트 결과</dt>
              <dd>{r.success ? "성공" : "실패"}</dd>
              <dt>실행 시각</dt>
              <dd>{time(r.requestedAt)} KST</dd>
              <dt>수신 크기</dt>
              <dd>{size(r)}</dd>
              <dt>응답 형식</dt>
              <dd>{o.format || "미기록"}</dd>
              {o.report && (
                <>
                  <dt>업무 코드</dt>
                  <dd>{o.report.code || "미확인"}</dd>
                  <dt>전송 횟수</dt>
                  <dd>{o.report.attempts.length}회</dd>
                  <dt>호출 예산</dt>
                  <dd>
                    {o.report.used} / {o.report.limit}회
                  </dd>
                </>
              )}
            </dl>
          </>
        ) : tab === "헤더" ? (
          <Headers run={r} />
        ) : tab === "구조" ? (
          <Structure run={r} />
        ) : (
          <ProviderPanel run={r} />
        )}
      </div>
      <footer>
        {r.active ? (
          <a className="button" href={"#repeat/" + id}>
            다시 테스트
          </a>
        ) : (
          <p>삭제된 API</p>
        )}
      </footer>
    </RecordDrawer>
  );
}
function path(r: Run) {
  const raw = r.observation.requestUrl;
  return raw ? raw.replace(/^https?:\/\/[^/]+/, "") || "/" : "경로 미기록";
}
const initial = {
  api: "",
  period: "1",
  success: "",
  sort: "desc",
  start: "",
  end: "",
};
export function History({
  apis,
  initialId,
}: {
  apis: Api[];
  initialId?: string;
}) {
  const [query, setQuery] = useViewState("tests:filters", initial),
    [anchor, reset] = useState(Date.now);
  const [record, show] = useState(Number(initialId) || 0);
  const [selected, pick] = useState<Run[]>([]);
  const [offset, move] = useViewState("tests:offset", 0);
  const [slot, capacity] = useCapacity(
    30,
    ".apiToolbar,.projectHeading,.apiSelection,.apiDates",
    !!selected.length + ":" + query.period,
  );
  const page = Math.floor(offset / capacity);
  function change(changes: Partial<typeof initial>) {
    setQuery({ ...query, ...changes });
    move(0);
    show(0);
    reset(Date.now());
  }
  const params = new URLSearchParams({
    page: String(page),
    size: String(capacity),
    sort: query.sort,
  });
  if (query.api) params.set("api", query.api);
  if (query.success) params.set("success", query.success);
  const custom = query.period === "custom";
  if (Number(query.period))
    params.set(
      "from",
      new Date(anchor - Number(query.period) * 86400000).toISOString(),
    );
  const validDate = (date: string) => !date || /^\d{4}-\d{2}-\d{2}$/.test(date);
  const invalid =
    custom &&
    (!validDate(query.start) ||
      !validDate(query.end) ||
      !!(query.start && query.end && query.start > query.end));
  if (custom && !invalid && query.start)
    params.set("from", query.start + "T00:00:00+09:00");
  if (custom && !invalid && query.end)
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
    "executions/search?" + params,
    !invalid,
  );
  const data = resultPage ?? previous;
  const pending = !!previous;
  const pages = Math.max(1, Math.ceil((data?.total || 0) / capacity));
  return (
    <>
      <div
        className="apiSlot testHistory"
        ref={slot}
        aria-busy={!invalid && !resultPage && !error}
      >
        <div className="opList">
          <div className="apiToolbar">
            <select
              aria-label="API 필터"
              value={query.api}
              onChange={(e) => change({ api: e.target.value })}
            >
              <option value="">전체 API</option>
              {apis.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select
              aria-label="기간"
              value={query.period}
              onChange={(e) => change({ period: e.target.value })}
            >
              <option value="1">최근 24시간</option>
              <option value="7">최근 7일</option>
              <option value="30">최근 30일</option>
              <option value="0">전체 기간</option>
              <option value="custom">직접 지정</option>
            </select>
            <select
              aria-label="결과"
              value={query.success}
              onChange={(e) => change({ success: e.target.value })}
            >
              <option value="">전체 상태</option>
              <option value="true">성공</option>
              <option value="false">실패</option>
            </select>
            <button
              className="compareAction"
              disabled={selected.length !== 2}
              onClick={() =>
                (location.hash =
                  "compare/" + selected.map((r) => r.id).join("/"))
              }
            >
              비교 {selected.length} / 2
            </button>
          </div>
          {custom && (
            <div className="apiDates">
              <input
                type="date"
                aria-label="시작일"
                value={query.start}
                onChange={(e) => change({ start: e.target.value })}
              />
              <input
                type="date"
                aria-label="종료일"
                value={query.end}
                onChange={(e) => change({ end: e.target.value })}
              />
            </div>
          )}
          {selected.length > 0 && (
            <div className="apiSelection">
              <span>
                {name(selected[0])} ·{" "}
                {selected.map((r) => "#" + r.id).join(" → ")}
              </span>
              <button className="plain" onClick={() => pick([])}>
                선택 해제
              </button>
            </div>
          )}
          <div className="testColumns projectHeading">
            <span>API / 경로</span>
            <span>상태</span>
            <span>응답 시간</span>
            <span>실행 시각</span>
          </div>
          {invalid ? (
            <Empty>기간을 확인하세요.</Empty>
          ) : !data ? (
            <Wait error={error} />
          ) : !data.items.length ? (
            <Empty>
              조건에 맞는 테스트 기록이 없습니다.{" "}
              <button
                className="plain"
                onClick={() => change({ ...initial, period: "0" })}
              >
                전체 기록 보기
              </button>
            </Empty>
          ) : (
            data.items.map((r, i) => {
              const checked = selected.some((x) => x.id === r.id);
              return (
                <RecordRow
                  pending={pending}
                  key={r.id}
                  id={r.id}
                  checked={checked}
                  locked={
                    !checked &&
                    (selected.length === 2 ||
                      (!!selected.length && selected[0].apiId !== r.apiId))
                  }
                  onToggle={() =>
                    pick(
                      checked
                        ? selected.filter((x) => x.id !== r.id)
                        : [...selected, r].sort((a, b) => a.id - b.id),
                    )
                  }
                  current={r.id === record}
                  open={() => {
                    move(page * capacity + i);
                    show(r.id);
                  }}
                  href={"#result/" + r.id}
                >
                  <div className="runIdentity">
                    <b title={name(r)}>{name(r)}</b>
                    <code title={r.observation.requestUrl || ""}>
                      {r.method} {path(r)}
                    </code>
                  </div>
                  <span
                    className="signal"
                    data-state={r.success ? "정상" : "실패"}
                    title={r.failure || "성공"}
                  >
                    {r.externalStatus ?? "실패"}
                  </span>
                  <span className="testMs">{r.durationMs} ms</span>
                  <time
                    dateTime={r.requestedAt}
                    title={time(r.requestedAt) + " KST"}
                  >
                    {time(r.requestedAt)}
                  </time>
                </RecordRow>
              );
            })
          )}
          <div className="projectFoot">
            <span>전체 {data?.total ?? 0}건</span>
            <select
              value={query.sort}
              aria-label="정렬"
              onChange={(e) => change({ sort: e.target.value })}
            >
              <option value="desc">최신순</option>
              <option value="asc">과거순</option>
              <option value="slow">느린 순</option>
            </select>
            <RecordPager
              page={page}
              pages={pages}
              go={(n) => {
                move(n * capacity);
                show(0);
              }}
            />
          </div>
        </div>
      </div>
      {!!record && (
        <ExecutionPanel
          key={record}
          id={record}
          close={() => (initialId ? (location.hash = "history") : show(0))}
        />
      )}
    </>
  );
}
function delta(n: number | null, unit: string) {
  return n === null ? "비교 불가" : (n > 0 ? "+" : "") + n + " " + unit;
}
export function Comparison({ id, other }: { id: string; other: string }) {
  const { data, error } = useData<Diff>(
    `executions/${id}/compare?with=${other}`,
  );
  const [slot, capacity] = useCapacity();
  const [index, move] = useState(0);
  if (!data) return <Wait error={error} />;
  const { before: a, after: b, coverage, changes } = data;
  const page = Math.floor(index / capacity);
  return (
    <>
      <Title title="응답 비교" sub={name(a) + " · #" + id + " → #" + other}>
        <a href={"#compare/" + other + "/" + id} className="button">
          순서 바꾸기
        </a>
        <a href="#history" className="button">
          전체 기록
        </a>
      </Title>
      <section className="scroll">
        <table className="diff">
          <thead>
            <tr>
              <th>비교 항목</th>
              {[a, b].map((r) => (
                <th key={r.id}>
                  <a className="link" href={"#result/" + r.id}>
                    #{r.id}
                    <span> · {time(r.requestedAt)}</span>
                  </a>
                </th>
              ))}
              <th>변화</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>HTTP 상태</td>
              <td>
                <Status run={a} />
              </td>
              <td>
                <Status run={b} />
              </td>
              <td>{a.externalStatus === b.externalStatus ? "동일" : "변경"}</td>
            </tr>
            <tr>
              <td>응답 시간</td>
              <td>{a.durationMs} ms</td>
              <td>{b.durationMs} ms</td>
              <td>{delta(data.durationDeltaMs, "ms")}</td>
            </tr>
            <tr>
              <td>수신 크기</td>
              <td>{size(a)}</td>
              <td>{size(b)}</td>
              <td>{delta(data.bytesDelta, "B")}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <section className="list comparison">
        <header>
          <h2>응답 구조 변화</h2>
          <Pager
            page={page}
            set={(n) => move(n * capacity)}
            more={(page + 1) * capacity < changes.length}
          />
        </header>
        {coverage === "UNAVAILABLE" ? (
          <Empty>한쪽 이상의 응답 구조가 없어 비교할 수 없습니다.</Empty>
        ) : (
          <>
            {coverage === "PARTIAL" && (
              <div className="note caution">
                마스킹 또는 분석 한도로 일부만 비교했습니다. 보이지 않는 경로는
                실제 삭제와 구분할 수 없습니다.
              </div>
            )}
            {changes.length ? (
              <div className="slot" ref={slot}>
                <table className="changes">
                  <thead>
                    <tr>
                      <th>변화</th>
                      <th>구조 경로</th>
                      <th>이전 타입</th>
                      <th>이후 타입</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changes
                      .slice(page * capacity, (page + 1) * capacity)
                      .map((c) => (
                        <tr key={c.path}>
                          <td>
                            <b className={"pill " + c.kind}>
                              {c.kind === "ADDED"
                                ? "추가"
                                : c.kind === "REMOVED"
                                  ? "미관찰"
                                  : "타입 변경"}
                            </b>
                          </td>
                          <td>
                            <code>{c.path}</code>
                          </td>
                          <td>{c.before.join(" | ") || "—"}</td>
                          <td>{c.after.join(" | ") || "—"}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>
                {coverage === "PARTIAL"
                  ? "분석 범위에서 확인 가능한 차이가 없습니다."
                  : "관찰한 경로와 타입이 같습니다."}
              </Empty>
            )}
          </>
        )}
        <p className="foot">
          배열은 [*]로 묶습니다. 미관찰은 이번 응답에서 보이지 않았다는
          뜻입니다.
        </p>
      </section>
    </>
  );
}
