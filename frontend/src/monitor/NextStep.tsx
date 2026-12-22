import { useRef, useState } from "react";
import type { Data, Entry, Endpoint, Run } from "./types";
import { advice, checkPolicy, categories, stale, verdict } from "./guidance";
import { isSource, SourceRecovery } from "./SourceRecovery";
import { request, time, useData } from "../model";

type Props = {
  d: Data;
  s: Entry;
  e: Endpoint;
  record?: Run;
  reload: () => void;
};

export function NextStep({ d, s, e, record, reload }: Props) {
  const r = e.latest;
  const goal = categories.find((c) => c.kind === e.kind)?.goal;
  const companion = isSource(d, s, e);
  const old = !!record && record.id !== r?.id;
  const panel = companion ? (
    <SourceRecovery key="source" d={d} e={e} old={old} reload={reload} />
  ) : null;
  const history = useData<Run[]>(
    "monitor/history?endpoint=" + e.id + "&maxId=" + r?.id + "&size=5",
    !!r && !old,
  );
  const [outcome, set] = useState("");
  const [savedId, save] = useState<number>();
  const lock = useRef(false);
  if (!goal) return null;
  const active = s.state === "ACTIVE" && !stale(e, s);
  const state =
    r && active
      ? e.awaitingAutomatic
        ? "재확인 대기"
        : verdict(r, goal)
      : "미확인";
  if (old) {
    if (!r || r.id < record.id)
      return (
        <aside className="guide">
          현재 상태를 다시 불러오세요.{" "}
          <button onClick={reload}>새로고침</button>
        </aside>
      );
    return (
      <aside className="guide" data-result={state}>
        <strong>
          {state === "정상"
            ? "이후 정상 응답이 확인됐습니다"
            : "과거 기록입니다 · 최신 상태 " + state}
        </strong>
        <p>
          {time(r.at)} KST ·{" "}
          {state === "정상"
            ? "지금은 추가 조치가 필요 없습니다."
            : "아래 기록으로 현재 상태를 판단하지 마세요."}
        </p>
        <a className="link" href={"#observation/" + r.id}>
          최신 결과와 조치 보기
        </a>
        {panel}
      </aside>
    );
  }
  // The dashboard snapshot is authoritative. Ignore overlapping pages and
  // entries recorded after this snapshot until the dashboard refreshes.
  const recent = r ? [r] : [];
  if (r && Array.isArray(history.data)) {
    for (const row of history.data) {
      if (
        row.endpoint === e.id &&
        row.id < r.id &&
        !recent.some((x) => x.id === row.id)
      )
        recent.push(row);
      if (recent.length === 5) break;
    }
  }
  const step =
    companion && r?.failure === "UNHEALTHY" && s.state === "ACTIVE"
      ? {
          title: "기관의 최신 상태를 확인해야 합니다",
          action:
            "점검기에는 연결됐지만 저장된 결과가 오래됐거나 기관 조회에 실패했습니다.",
          wait: true,
        }
      : advice(d, s, e, recent, goal);
  const { route, reason, schedule } = checkPolicy(d, s, e);
  const limited = !!reason || !!step.wait || e.awaitingAutomatic;
  async function check() {
    if (lock.current || limited) return;
    lock.current = true;
    set("확인 중…");
    try {
      const saved = await request<number>(
        "monitor/endpoints/" + e.id + "/check",
        "POST",
        {},
      );
      if (record && location.hash === "#observation/" + record.id)
        location.hash = "#observation/" + saved;
      save(saved);
      set("점검 결과를 저장했습니다.");
    } catch (err) {
      set(
        err instanceof Error && /^(409|429)/.test(err.message)
          ? err.message
          : "결과를 확인하지 못했습니다. 재호출 전에 기록을 확인하세요.",
      );
    } finally {
      reload();
    }
  }
  return (
    <aside className="guide" data-result={state} aria-label="다음 조치">
      <strong>{step.title}</strong>
      <p>{step.action}</p>
      {recent.length > 0 && (
        <div className="trail">
          <a href={"#observations/" + s.id + "/" + e.id} className="link">
            최근 {recent.length}회 · 최신순
          </a>
          {recent.map((x) => {
            const value = verdict(x, goal);
            const text =
              value === "부분"
                ? "부분"
                : x.failure
                  ? x.failure === "HTTP_ERROR"
                    ? x.status
                    : x.failure === "TIMEOUT"
                      ? "초과"
                      : "오류"
                  : x.ms + " ms";
            return (
              <span
                key={x.id}
                aria-label={time(x.at) + " KST · " + value + " · " + text}
                title={time(x.at) + " KST · " + value}
                data-result={value}
              >
                {text}
              </span>
            );
          })}
        </div>
      )}
      {history.error && (
        <small>이력을 불러오지 못해 마지막 관측만 표시합니다.</small>
      )}
      <small>
        {schedule}
        {route &&
          Number.isFinite(e.used) &&
          " · 오늘 경로 잔여 " + Math.max(0, route.dailyLimit - e.used) + "회"}
      </small>
      {reason && <p>{reason}</p>}
      {panel}
      {!limited && !outcome && (
        <div className="quickCheck">
          <button className="primary" onClick={check}>
            지금 한 번 확인
          </button>
          <small>
            경로 한도 1회 사용
            {s.automatic && e.minutes > 0
              ? " · 다음 예약이 미뤄질 수 있습니다"
              : ""}
          </small>
        </div>
      )}
      {outcome && (
        <p role="status">
          {outcome}
          {savedId && r?.id === savedId && (
            <>
              {" "}
              {r.failure
                ? "같은 경로에서 다시 실패했습니다."
                : e.awaitingAutomatic
                  ? "정상 응답을 받았습니다. 자동 복구 확인을 기다립니다."
                  : verdict(r, goal) === "지연"
                    ? "응답이 여전히 느립니다."
                    : "정상 응답을 받았습니다."}
            </>
          )}
          {savedId && (
            <>
              {" "}
              <a className="link" href={"#observation/" + savedId}>
                결과 보기
              </a>
            </>
          )}
        </p>
      )}
    </aside>
  );
}
