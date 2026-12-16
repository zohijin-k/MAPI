import { useState } from "react";
import { type TreeNode } from "./model";
import { Pager, useCapacity } from "./shared";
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
