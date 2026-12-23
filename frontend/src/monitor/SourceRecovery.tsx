import { useEffect, useRef, useState } from "react";
import { request, time } from "../model";
import { checkPolicy } from "./guidance";
import type { Data, Endpoint, Entry } from "./types";

type Target = { name: string; id: number; observation: number };
type Receipt = {
  observation: number;
  refreshed: boolean;
  reason: string;
  checkedAt: string;
  failure: string | null;
};
type Row = Target & { result?: Receipt; error?: string };

export const explanations: Record<string, string> = {
  AUTH: "인증이 거부됐어요. 기관 API 키와 사용 승인을 확인하세요.",
  CONFIG:
    "기관 장애가 아니에요. 점검기가 설정 파일(.env)이나 API 키를 찾지 못했어요. StepNav 폴더와 .env가 그대로 있는지, 키가 채워져 있는지 확인하세요.",
  LIMIT: "기관 호출 제한 중입니다. 다음 갱신을 기다리세요.",
  NETWORK: "기관 서버와 연결되지 않았습니다.",
  FORMAT: "기관 응답의 필수 항목을 확인하지 못했습니다.",
  HTTP: "기관이 오류를 반환했습니다.",
  STALE: "점검 기록의 유효 시간이 지났습니다.",
};

// Only the server advertises compatible companions. See docs/API_SPEC.md
// (로컬 기관 점검기 연결) before enabling this for a new local installation.
export function isSource(d: Data, s: Entry, e: Endpoint) {
  return (
    s.project.environment === "Local" &&
    e.kind === "HEALTH" &&
    e.path === "/api/health" &&
    d.sourceProbes?.includes(s.project.origin) === true
  );
}
// A configuration problem stops the companion before it contacts the provider.
export const misconfigured = (d: Data, s: Entry, e: Endpoint) =>
  isSource(d, s, e) &&
  e.latest?.failure === "UNHEALTHY" &&
  d.sourceFaults?.[s.project.origin] === "CONFIG";
function targets(d: Data): Target[] {
  if (d.paused) return [];
  return d.services.flatMap((s) =>
    s.endpoints.flatMap((e) =>
      isSource(d, s, e) &&
      e.verified &&
      e.latest?.failure === "UNHEALTHY" &&
      // Asking again cannot repair a missing file or key.
      !misconfigured(d, s, e) &&
      !checkPolicy(d, s, e).reason
        ? [{ name: s.project.name, id: e.id, observation: e.latest.id }]
        : [],
    ),
  );
}

export function SourceRecovery({
  d,
  e,
  old,
  reload,
}: {
  d: Data;
  e: Endpoint;
  old: boolean;
  reload: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const group = targets(d);
  const own = group.find((t) => t.id === e.id);
  const s = d.services.find((x) => x.endpoints.some((y) => y.id === e.id));

  async function start(list: Target[]) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setRows(list);
    try {
      // Send only the failures shown when the operator clicked. A changed
      // observation, a paused monitor or a spent budget is rejected server-side.
      for (const t of list) {
        if (!mounted.current) break;
        let update: Partial<Row>;
        try {
          const result = await request<Receipt>(
            "monitor/endpoints/" + t.id + "/recheck-source",
            "POST",
            { observation: t.observation },
          );
          update = { result };
        } catch (err) {
          update = {
            error:
              err instanceof Error && /^(409|429)/.test(err.message)
                ? err.message.split(" (요청 ")[0].replace(/^\d+ · /, "")
                : "결과를 확인하지 못했습니다. 기록을 다시 불러오세요.",
          };
        }
        if (mounted.current)
          setRows((current) =>
            current.map((row) =>
              row.id === t.id ? { ...row, ...update } : row,
            ),
          );
      }
    } finally {
      lock.current = false;
      if (mounted.current) {
        setBusy(false);
        reload();
      }
    }
  }
  if (rows.length) {
    const ok = rows.filter((row) => row.result && !row.result.failure).length;
    const done = rows.filter((row) => row.result || row.error).length;
    return (
      <section className="sourceRecovery" aria-live="polite">
        <strong
          data-result={busy ? "지연" : ok === rows.length ? "정상" : "실패"}
        >
          {busy
            ? "점검 중 · " + done + " / " + rows.length
            : "정상 응답 " + ok + " / " + rows.length + "개"}
        </strong>
        {rows.map(({ id, name, result: r, error }) => (
          <div key={id} className="sourceRow">
            <b>{name}</b>
            {r ? (
              <>
                <a className="link" href={"#observation/" + r.observation}>
                  {r.failure ? "실패 기록" : "정상 기록"} 보기
                </a>
                <small>
                  {r.refreshed ? "원본 갱신" : "저장된 결과"} ·{" "}
                  {time(r.checkedAt)} KST
                </small>
                {r.failure && (
                  <span>
                    {explanations[r.reason] ??
                      "상태 검사를 통과하지 못했습니다. 최신 기록을 확인하세요."}
                  </span>
                )}
              </>
            ) : (
              <span>{error ?? "확인 중…"}</span>
            )}
          </div>
        ))}
        {ok > 0 && (
          <small>
            자동 관측을 사용하는 경로는 다음 자동 점검이 성공하면 복구 알림을
            보냅니다.
          </small>
        )}
        {!busy && (
          <button
            type="button"
            onClick={() => {
              setRows([]);
              reload();
            }}
          >
            현재 상태 보기
          </button>
        )}
      </section>
    );
  }
  if (old || (s && misconfigured(d, s, e))) return null;
  if (!own)
    return !e.verified && e.latest?.failure === "UNHEALTHY" ? (
      <small>프로젝트 상세에서 먼저 경로를 확인하세요.</small>
    ) : d.paused && e.latest?.failure === "UNHEALTHY" ? (
      <small>자동 관측을 재개하면 원본을 확인할 수 있습니다.</small>
    ) : null;
  return (
    <section className="sourceRecovery">
      <p>{group.map((t) => t.name).join(" · ")}</p>
      <small>
        마지막 조회에서 1시간이 지난 기관만 새로 조회하고, 각 경로를 한 번씩
        점검합니다. 다음 예약은 유지됩니다.
      </small>
      <div className="quickCheck">
        <button type="button" className="primary" onClick={() => start(group)}>
          {group.length > 1
            ? "실패 " + group.length + "곳 갱신·확인"
            : "원본 갱신·확인"}
        </button>
        {group.length > 1 && (
          <button type="button" onClick={() => start([own])}>
            이곳만 확인
          </button>
        )}
      </div>
    </section>
  );
}
