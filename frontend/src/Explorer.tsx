import { ProviderPanel } from "./ProviderPanel";
import { useState, useSyncExternalStore } from "react";
import {
  type Api,
  type Catalog,
  type Run,
  type TreeNode,
  explain,
  name,
  size,
  time,
  useData,
} from "./model";
import { Execution } from "./Library";
import { Empty, Status, Title, Wait, Pager, useCapacity } from "./shared";

const java: Record<string, string> = {
  ARRAY: "List<T> · 원소 타입 확인",
  OBJECT: "DTO 또는 Map<String, Object>",
  STRING: "String",
  NUMBER: "BigDecimal · 범위 확인",
  BOOLEAN: "Boolean",
  NULL: "null 허용 참조 타입 · 추가 관찰 필요",
  MASKED: "비공개",
};
function path(nodes: TreeNode[], i: number): string {
  const n = nodes[i];
  if (n.parent === null) return "$";
  return (
    path(nodes, n.parent) +
    (n.index !== null
      ? "[" + n.index + "]"
      : n.field !== null
        ? "[" + JSON.stringify(n.field) + "]"
        : "[비공개]")
  );
}
export function Tree({ nodes }: { nodes: TreeNode[] }) {
  const [current, select] = useState(0);
  const [closed, collapse] = useState<number[]>([]);
  const detail = nodes[current];
  const [slot, capacity] = useCapacity(128);
  const [index, move] = useState(0);
  const visible: { i: number; level: number; branch: boolean }[] = [];
  function visit(i: number, level: number) {
    const children = nodes.flatMap((node, k) => (node.parent === i ? [k] : []));
    visible.push({ i, level, branch: children.length > 0 });
    if (!closed.includes(i)) children.forEach((k) => visit(k, level + 1));
  }
  visit(0, 0);
  const page = Math.min(
    Math.floor(index / capacity),
    Math.ceil(visible.length / capacity) - 1,
  );
  return (
    <div className="treegrid">
      <div className="tree">
        <div ref={slot} className="branches">
          {visible
            .slice(page * capacity, (page + 1) * capacity)
            .map(({ i, level, branch }) => {
              const n = nodes[i];
              const key =
                i === 0
                  ? "$"
                  : (n.field ??
                    (n.index !== null ? "[" + n.index + "]" : "비공개"));
              const expanded = !closed.includes(i);
              return (
                <div
                  key={i}
                  className={"node" + (current === i ? " selected" : "")}
                  style={{
                    paddingInlineStart: "calc(" + level + " * var(--step))",
                  }}
                >
                  {branch ? (
                    <button
                      aria-expanded={expanded}
                      aria-label={key + (expanded ? " 접기" : " 펼치기")}
                      onClick={() =>
                        collapse(
                          expanded
                            ? [...closed, i]
                            : closed.filter((k) => k !== i),
                        )
                      }
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="m9 5 7 7-7 7" />
                      </svg>
                    </button>
                  ) : (
                    <span />
                  )}
                  <button
                    aria-pressed={current === i}
                    onClick={() => select(i)}
                  >
                    <code title={key}>{key || '""'}</code>
                    <b className={"pill " + n.type}>
                      {n.type}
                      {n.length != null ? " [" + n.length + "]" : ""}
                    </b>
                  </button>
                </div>
              );
            })}
        </div>
        <div className="tree-foot">
          <small>노드 {visible.length}개</small>
          <Pager
            page={page}
            more={(page + 1) * capacity < visible.length}
            set={(n) => move(n * capacity)}
          />
        </div>
      </div>
      <aside className="inspector">
        <h3>노드 상세</h3>
        <p>구조 경로</p>
        <code>{path(nodes, current)}</code>
        <p>관찰 타입</p>
        <b className={"pill " + detail.type}>{detail.type}</b>
        {detail.type === "ARRAY" && (
          <>
            <p>배열 길이</p>
            {detail.length ?? "미기록"}
          </>
        )}
        <p>Java 타입 후보</p>
        <code>{java[detail.type]}</code>
        <hr />
        <small>
          이 응답에서 관찰한 타입입니다. 필수 여부와 다음 응답의 타입은 확정할
          수 없습니다.
        </small>
      </aside>
    </div>
  );
}
function Headers({ items }: { items: Record<string, string> }) {
  return (
    <dl>
      {Object.entries(items).length ? (
        Object.entries(items).map(([key, value]) => (
          <div className="entry" key={key}>
            <dt>{key}</dt>
            <dd>
              <code>{value}</code>
            </dd>
          </div>
        ))
      ) : (
        <dt>기록 없음</dt>
      )}
    </dl>
  );
}
function Rerun({ r, catalog }: { r: Run; catalog: Catalog }) {
  const { data: api, error } = useData<Api>("apis/" + r.apiId);
  if (!api) return <Wait error={error} />;
  // Start with the saved public values only when the definition still allows them.
  const query = new URLSearchParams(r.observation.requestUrl?.split("?")[1]);
  const initial = { ...api.parameters };
  if (api.target === r.observation.target) {
    if (initial.pageNo && query.has("pageNo"))
      initial.pageNo = Number(query.get("pageNo"));
    if (initial.numOfRows && query.has("numOfRows"))
      initial.numOfRows = Number(query.get("numOfRows"));
    const format = query.get("_type") || query.get("dataType");
    if (initial.type && format) initial.type = format.toLowerCase();
  }
  return <Execution api={api} catalog={catalog} inline initial={initial} />;
}

const narrow = window.matchMedia("(max-width:740px)");
function watchWidth(update: () => void) {
  narrow.addEventListener("change", update);
  return () => narrow.removeEventListener("change", update);
}
export function Explorer({ id, catalog }: { id: string; catalog: Catalog }) {
  const { data: r, error } = useData<Run>("executions/" + id);
  const compact = useSyncExternalStore(watchWidth, () => narrow.matches);
  const [view, change] = useState("default");
  if (!r) return <Wait error={error} />;
  const o = r.observation;
  const report = o.report;
  const tab =
    view === "default" || view === "provider"
      ? compact && report
        ? "provider"
        : "tree"
      : view;
  return (
    <>
      <Title
        title="응답 탐색기"
        sub={name(r) + " · 실행 #" + id + " · " + time(r.requestedAt) + " KST"}
      >
        {r.active ? (
          <>
            <a href={"#api/" + r.apiId} className="button">
              API 상세
            </a>
            <button
              className="primary"
              aria-pressed={tab === "repeat"}
              onClick={() => change(tab === "repeat" ? "default" : "repeat")}
            >
              {tab === "repeat" ? "결과 보기" : "다시 실행"}
            </button>
          </>
        ) : (
          <span className="pill NULL">삭제된 API</span>
        )}
      </Title>
      {tab !== "repeat" && (
        <section className="overview">
          <div className="summary">
            <Status run={r} />
            <span title="실행 이력 저장 성공">저장 201</span>
            <b>{r.durationMs} ms</b>
            <b>{size(r)}</b>
            <b>
              {o.format === "UNPARSED" ? "분석 불가" : o.format || "미기록"}
            </b>
            {report && (
              <span>
                전송 {report.attempts.length}회 · 예산 {report.used}/
                {report.limit}
              </span>
            )}
          </div>
          <div className="url">
            <code className="method">{r.method}</code>
            <code>{o.requestUrl || "이전 실행 · URL 미기록"}</code>
          </div>
          {r.failure && (
            <div className="warning">
              <b>{r.failure}</b> · {explain[r.failure]}{" "}
              {r.externalStatus === 429
                ? "대기 종료 시각과 응답 헤더를 확인하세요."
                : ""}
            </div>
          )}
        </section>
      )}
      {tab === "repeat" ? (
        <Rerun r={r} catalog={catalog} />
      ) : (
        <section
          className={"explore" + (report && !compact ? " with-report" : "")}
        >
          <div className="response-pane">
            <div className="tabs">
              {report && compact && (
                <button
                  aria-pressed={tab === "provider"}
                  onClick={() => change("provider")}
                >
                  기관 요약
                </button>
              )}
              <button
                aria-pressed={tab === "tree"}
                onClick={() => change("tree")}
              >
                {o.format === "XML"
                  ? "XML 구조 맵"
                  : !o.shape
                    ? "구조 맵"
                    : "JSON 구조 맵"}
              </button>
              <button
                aria-pressed={tab === "headers"}
                onClick={() => change("headers")}
              >
                요청·응답 헤더
              </button>
            </div>
            {tab === "provider" ? (
              <ProviderPanel run={r} />
            ) : tab === "tree" ? (
              o.shape ? (
                <>
                  {o.shape.truncated && (
                    <div className="note caution">
                      민감 필드 또는 분석 한도로 일부만 표시합니다.
                    </div>
                  )}
                  {o.format === "XML" && (
                    <small className="xml-note">
                      XML의 item은 배열, 요소 내용은 문자열로 표시합니다.
                    </small>
                  )}
                  <Tree nodes={o.shape.nodes} />
                </>
              ) : (
                <Empty>분석 가능한 응답 구조가 없습니다.</Empty>
              )
            ) : (
              <div className="stack headers">
                <h3>요청 헤더</h3>
                <Headers items={o.requestHeaders} />
                <h3>응답 헤더</h3>
                <Headers items={o.responseHeaders} />
                <p>
                  헤더 수신 시각 (KST) ·{" "}
                  {r.respondedAt ? time(r.respondedAt) : "수신하지 못함"}
                </p>
              </div>
            )}
          </div>
          {!compact && <ProviderPanel run={r} />}
        </section>
      )}
    </>
  );
}
