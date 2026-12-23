import { Icon } from "./Records";
import { Selection } from "./Selection";
import { useState } from "react";
import { type Run, explain, size, time } from "./model";
import { Tree } from "./Explorer";
import { ProviderPanel } from "./ProviderPanel";

export type Submitted = { run: Run; body: unknown };
function xml(value: unknown, depth = 0): string {
  const indent = "  ".repeat(depth);
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, v]) =>
      (Array.isArray(v) ? v : [v]).map((item) => {
        const text =
          item !== null && typeof item === "object"
            ? "\n" + xml(item, depth + 1) + "\n" + indent
            : String(item ?? "")
                .replaceAll("&", "&amp;")
                .replaceAll("<", "&lt;")
                .replaceAll(">", "&gt;");
        return indent + "<" + key + ">" + text + "</" + key + ">";
      }),
    )
    .join("\n");
}
export function Failure({ run: r }: { run: Run }) {
  return r.failure ? (
    <p className="warning">
      <strong>{r.failure}</strong> ·{" "}
      {explain[r.failure] || "응답을 확인하세요."}
      {!r.observation.bodyComplete &&
        " · 부분 수신 " + r.observation.bytesRead + " B"}
    </p>
  ) : null;
}
export function Headers({ run: r }: { run: Run }) {
  return (
    <div className="headerData">
      {[
        ["응답 헤더", r.observation.responseHeaders],
        ["요청 헤더", r.observation.requestHeaders],
      ].map(([title, headers]) => (
        <section key={String(title)}>
          <h3>{String(title)}</h3>
          <dl>
            {Object.keys(headers).length ? (
              Object.entries(headers).map(([k, v]) => (
                <div className="entry" key={k}>
                  <dt>{k}</dt>
                  <dd>
                    <code>{v}</code>
                  </dd>
                </div>
              ))
            ) : (
              <dt>수신 정보 없음</dt>
            )}
          </dl>
        </section>
      ))}
      {r.respondedAt && <small>헤더 수신 {time(r.respondedAt)} KST</small>}
    </div>
  );
}
export function Structure({ run }: { run: Run }) {
  const { shape, format } = run.observation;
  return shape?.nodes.length ? (
    <>
      {shape.truncated && (
        <p className="note">민감 필드 또는 분석 한도로 일부만 표시합니다.</p>
      )}
      <div className="opTree">
        <Tree nodes={shape.nodes} />
      </div>
      {format === "XML" && <small>XML의 item은 배열로 정규화됩니다.</small>}
    </>
  ) : (
    <p className="empty">분석 가능한 응답 구조가 없습니다.</p>
  );
}
export function Response({
  result,
  busy,
  hint,
}: {
  result?: Submitted;
  busy: boolean;
  hint?: string;
}) {
  const [tab, choose] = useState("본문"),
    [copied, copy] = useState("");
  const r = result?.run,
    o = r?.observation;
  const body =
    result?.body == null
      ? ""
      : o?.format === "XML"
        ? xml(result.body)
        : JSON.stringify(result.body, null, 2);
  const copyValue =
    tab === "본문"
      ? body
      : tab === "헤더"
        ? JSON.stringify(o?.responseHeaders, null, 2)
        : tab === "구조" && o?.shape
          ? JSON.stringify(o.shape, null, 2)
          : "";
  return (
    <section className="responseArea" aria-live="polite">
      <header>
        <h2>응답</h2>
        {r && (
          <div className="responseStatus">
            <b className={r.success ? "successText" : "opError"}>
              {r.externalStatus === 200
                ? "200 OK"
                : r.externalStatus
                  ? "HTTP " + r.externalStatus
                  : "응답 없음"}
            </b>
            {o?.report?.code && <span>업무 {o.report.code}</span>}
            <span>{r.durationMs.toLocaleString()} ms</span>
            <span>{size(r)}</span>
          </div>
        )}
      </header>
      {r && <Failure run={r} />}
      <div className="responseTabs">
        <div className="recordKinds" role="group" aria-label="응답 보기">
          {["본문", "헤더", "구조", ...(o?.report ? ["기관 정보"] : [])].map(
            (t) => (
              <button
                key={t}
                aria-pressed={t === tab}
                onClick={() => {
                  choose(t);
                  copy("");
                }}
              >
                {t}
              </button>
            ),
          )}
          <Selection />
        </div>
        <button
          className="plain copyButton"
          disabled={!copyValue}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(copyValue);
              copy("복사됨");
            } catch {
              copy("복사 실패");
            }
          }}
        >
          {copied || "복사"}
        </button>
      </div>
      {!r ? (
        <div className="empty responseHint" role="status">
          <Icon name="Test" />
          {busy ? (
            "응답 대기 중…"
          ) : (
            <>
              <strong>{hint || "요청을 전송하세요"}</strong>
              응답 본문과 헤더, 데이터 구조를 여기서 확인할 수 있어요.
            </>
          )}
        </div>
      ) : tab === "본문" ? (
        body ? (
          <>
            <pre className="codeView" tabIndex={0} aria-label="응답 본문">
              <code>
                {body.split("\n").map((line, i) => (
                  <span key={i}>
                    {line}
                    {"\n"}
                  </span>
                ))}
              </code>
            </pre>
            <small>
              {o?.format} · 보호된 본문 미리보기 · 원문은 저장하지 않습니다.
            </small>
          </>
        ) : (
          <p className="empty">안전하게 표시할 수 있는 본문이 없습니다.</p>
        )
      ) : tab === "헤더" ? (
        <Headers run={r} />
      ) : tab === "구조" ? (
        <Structure run={r} />
      ) : (
        <ProviderPanel run={r} />
      )}
    </section>
  );
}
