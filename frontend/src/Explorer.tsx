import { ProviderPanel } from "./ProviderPanel";
import { useState } from "react";
import {
  Braces,
  ChevronDown,
  ChevronRight,
  FileCode2,
  ListTree,
} from "lucide-react";
import {
  type Run,
  type TreeNode,
  explain,
  name,
  size,
  time,
  useData,
} from "./model";
import { Empty, Status, Title, Wait } from "./shared";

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
function Tree({ nodes }: { nodes: TreeNode[] }) {
  const [current, select] = useState(0);
  const [closed, collapse] = useState<number[]>([]);
  const detail = nodes[current];
  function branch(i: number) {
    const n = nodes[i],
      children = nodes
        .map((n, k) => (n.parent === i ? k : -1))
        .filter((k) => k >= 0);
    const expanded = !closed.includes(i);
    const key =
      i === 0
        ? "$"
        : (n.field ?? (n.index !== null ? "[" + n.index + "]" : "비공개"));
    return (
      <li key={i}>
        <div className={"node " + (current === i ? "selected" : "")}>
          {children.length ? (
            <button
              aria-label={key + " 펼침 전환"}
              aria-expanded={expanded}
              onClick={() =>
                collapse(
                  expanded ? [...closed, i] : closed.filter((k) => k !== i),
                )
              }
            >
              {expanded ? <ChevronDown /> : <ChevronRight />}
            </button>
          ) : (
            <span />
          )}
          <button aria-pressed={current === i} onClick={() => select(i)}>
            <code>{key || '""'}</code>
            <b className={"pill " + n.type}>
              {n.type}
              {n.length !== null ? " [" + n.length + "]" : ""}
            </b>
          </button>
        </div>
        {expanded && children.length > 0 && <ul>{children.map(branch)}</ul>}
      </li>
    );
  }
  return (
    <div className="treegrid">
      <div className="tree">
        <ul>{branch(0)}</ul>
      </div>
      <aside className="inspector">
        <h3>
          <Braces />
          노드 상세
        </h3>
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
export function Explorer({ id }: { id: string }) {
  const { data: r, error } = useData<Run>("executions/" + id);
  const [tab, change] = useState("tree");
  if (!r) return <Wait error={error} />;
  const o = r.observation;
  return (
    <>
      <Title
        title="응답 탐색기"
        sub={name(r) + " · 실행 #" + id + " · " + time(r.requestedAt) + " KST"}
      >
        <a href="#history" className="button">
          호출 이력
        </a>
        {r.active ? (
          <a href={"#api/" + r.apiId} className="button primary">
            API 상세
          </a>
        ) : (
          <span className="pill NULL">삭제된 API</span>
        )}
      </Title>
      <section className="pad stack">
        <div className="url">
          <code className="method">{r.method}</code>
          <code>{o.requestUrl || "이전 실행 · URL 미기록"}</code>
        </div>
        <div className="summary">
          <Status run={r} />
          <span>
            응답 시간 <b>{r.durationMs} ms</b>
          </span>
          <span>
            수신 크기 <b>{size(r)}</b>
          </span>
          <span>
            형식{" "}
            <b>
              {o.format === "UNPARSED" ? "분석 불가" : o.format || "미기록"}
            </b>
          </span>
        </div>
        {r.failure && (
          <div className="warning">
            <b>{r.failure}</b> · {explain[r.failure]}{" "}
            {r.externalStatus === 429
              ? "Retry-After 헤더와 제공 기관의 한도를 확인하세요."
              : ""}
          </div>
        )}
      </section>
      <ProviderPanel run={r} />
      <section>
        <div className="tabs">
          <button aria-pressed={tab === "tree"} onClick={() => change("tree")}>
            <ListTree />
            {o.format === "XML"
              ? "XML 구조 맵"
              : o.report && !o.shape
                ? "구조 맵"
                : "JSON 구조 맵"}
          </button>
          <button
            aria-pressed={tab === "headers"}
            onClick={() => change("headers")}
          >
            <FileCode2 />
            요청·응답 헤더
          </button>
        </div>
        {tab === "tree" ? (
          o.shape ? (
            <>
              {o.shape.truncated && (
                <div className="note">
                  민감 필드 마스킹 또는 분석 한도로 일부 구조만 표시합니다.
                </div>
              )}
              {o.format === "XML" && (
                <div className="note">
                  XML 요소를 객체로 변환했습니다. item은 배열로, 요소 내용은
                  문자열로 표시합니다. 속성은 제외합니다.
                </div>
              )}
              <Tree nodes={o.shape.nodes} />
            </>
          ) : (
            <Empty>분석 가능한 응답 구조가 없습니다.</Empty>
          )
        ) : (
          <div className="pad stack">
            <h3>앱이 설정한 요청 헤더</h3>
            <Headers items={o.requestHeaders} />
            <h3>수집한 응답 헤더</h3>
            <Headers items={o.responseHeaders} />
            <p>
              응답 헤더 수신 시각 (KST) ·{" "}
              {r.respondedAt ? time(r.respondedAt) : "수신하지 못함"}
            </p>
          </div>
        )}
        <p className="foot">
          PostgreSQL에 실행 #{id} 저장 완료 · 본문 값은 보관하지 않습니다.
        </p>
      </section>
    </>
  );
}
