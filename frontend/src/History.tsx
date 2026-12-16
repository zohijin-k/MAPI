import { useState } from "react";
import { useData, type Diff, type Run, time, name, size } from "./model";
import { Empty, Pager, Status, Title, Wait, useCapacity } from "./shared";

export function Runs({
  rows,
  selected,
  toggle,
}: {
  rows: Run[];
  selected?: Run[];
  toggle?: (r: Run) => void;
}) {
  if (!rows.length)
    return <Empty>테스트 기록이 없습니다. 등록한 API를 실행해 보세요.</Empty>;
  return (
    <div className="scroll">
      <table className="runs">
        <thead>
          <tr>
            {toggle && <th>비교</th>}
            <th>API 이름</th>
            <th>메서드</th>
            <th>응답 상태</th>
            <th>응답 시간</th>
            <th>수신 크기</th>
            <th>요청 시각 (KST)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const active = selected?.some((x) => x.id === r.id);
            const locked =
              !!selected?.length &&
              !active &&
              (selected.length === 2 || selected[0].apiId !== r.apiId);
            return (
              <tr key={r.id} className={active ? "picked" : ""}>
                {toggle && (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"실행 " + r.id + " 선택"}
                      checked={active}
                      disabled={locked}
                      onChange={() => toggle(r)}
                    />
                  </td>
                )}
                <td>
                  <a className="rowName" href={"#result/" + r.id}>
                    {name(r)}
                    {toggle && <small> #{r.id}</small>}
                  </a>
                </td>
                <td>
                  <code className="method">{r.method}</code>
                </td>
                <td>
                  <Status run={r} />
                </td>
                <td>{r.durationMs} ms</td>
                <td>{size(r)}</td>
                <td className="muted">{time(r.requestedAt)}</td>
                <td>
                  <a
                    href={"#result/" + r.id}
                    className="link"
                    aria-label={"응답 보기 " + r.id}
                  >
                    응답 보기
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function History({ apiId }: { apiId?: number }) {
  const [offset, setOffset] = useState(0),
    [sort, setSort] = useState("desc"),
    [selected, select] = useState<Run[]>([]);
  const [slot, capacity] = useCapacity();
  const page = Math.floor(offset / capacity);
  const setPage = (n: number) => setOffset(n * capacity);
  const { data, error } = useData<Run[]>(
    (apiId ? "apis/" + apiId + "/" : "") +
      `executions?page=${page}&size=${capacity}&sort=${sort}`,
  );
  function toggle(r: Run) {
    select(
      selected.some((x) => x.id === r.id)
        ? selected.filter((x) => x.id !== r.id)
        : [...selected, r].sort((a, b) => a.id - b.id),
    );
  }
  return (
    <section className="list history">
      <header>
        <h2>{apiId ? "테스트 기록" : "전체 기록"}</h2>
        <div className="actions">
          <select
            aria-label="정렬"
            value={sort}
            onChange={(e) => {
              setPage(0);
              setSort(e.target.value);
            }}
          >
            <option value="desc">최신 등록순</option>
            <option value="asc">오래된 등록순</option>
            <option value="slow">응답이 느린 순</option>
          </select>
          <button
            className="primary"
            disabled={selected.length !== 2}
            onClick={() =>
              (location.hash = "compare/" + selected.map((r) => r.id).join("/"))
            }
          >
            응답 비교 ({selected.length}/2)
          </button>
        </div>
      </header>
      {selected.length > 0 && (
        <div className="note">
          API #{selected[0].apiId} ·{" "}
          {selected.map((r) => "#" + r.id).join(" → ")}{" "}
          <button className="plain" onClick={() => select([])}>
            선택 해제
          </button>
        </div>
      )}
      <div className="slot" ref={slot}>
        {data ? (
          <Runs rows={data} selected={selected} toggle={toggle} />
        ) : (
          <Wait error={error} />
        )}
      </div>
      <div className="list-foot">
        <Pager page={page} more={data?.length === capacity} set={setPage} />
      </div>
    </section>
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
