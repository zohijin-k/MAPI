import { useRef, useState } from "react";
import type { Data, Entry, Endpoint, Run } from "./types";
import { advice, checkPolicy, categories, stale, verdict } from "./guidance";
import { isSource, SourceRecovery } from "./SourceRecovery";
import { AGENCY, explain, fault, handsOff } from "./outage";
import { plan, execute } from "./Diagnosis";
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
  const [checking, setChecking] = useState(false);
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
      <aside className="guide" data-result={handsOff(d, s, e) ? "주의" : state}>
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
  // Only a stale companion response can trigger an automatic retry after HTTP 200.
  const retriedSource =
    companion && r?.automatic && r.attempts === 2 && r.firstStatus === 200;
  const reported = active ? fault(d, s, e) : undefined;
  const cause = reported && explain(reported, s.project.origin);
  const scheduled = checkPolicy(d, s, e).auto;
  const step =
    reported === "CONFIG"
      ? {
          title: "점검기 설정을 확인해야 해요",
          action:
            cause +
            " 고치기 전에는 다시 눌러도 바뀌지 않아요. " +
            (companion
              ? "고친 뒤에는 한 시간 간격의 다음 조회에서 자동으로 확인해요."
              : "고친 뒤 한 번 확인하세요."),
          wait: companion,
        }
      : reported === "HTTP"
        ? {
            title: "기관 장애로 보여요",
            action:
              AGENCY +
              " " +
              (scheduled
                ? "다음 자동 점검에서 다시 확인해요."
                : "자동으로 점검하지 않는 경로예요. 시간을 두고 한 번 확인하세요."),
            wait: scheduled,
          }
        : retriedSource && active && !r.failure && r.complete
          ? {
              title: "오래된 기관 정보를 자동으로 다시 확인했습니다",
              action:
                "새 상태 점검을 통과했습니다. 지금은 직접 갱신할 필요가 없습니다." +
                (r.ms > goal
                  ? " 표시된 시간에는 원본 확인 시간도 포함됩니다."
                  : ""),
              wait: true,
            }
          : companion && r?.failure === "UNHEALTHY" && s.state === "ACTIVE"
            ? {
                title: retriedSource
                  ? "자동으로 다시 확인했지만 여전히 실패합니다"
                  : "기관의 최신 상태를 확인해야 합니다",
                action: cause
                  ? cause
                  : retriedSource
                    ? "아래에서 기관의 오류 원인을 확인하세요. 한 시간 안에는 원본을 중복 호출하지 않습니다."
                    : "점검기에는 연결됐지만 저장된 결과가 오래됐거나 기관 조회에 실패했습니다.",
                wait: true,
              }
            : cause
              ? {
                  title: "기관 조회에 실패했습니다",
                  action: cause,
                  wait: scheduled,
                }
              : advice(d, s, e, recent, goal);
  const { route, reason, schedule, auto } = checkPolicy(d, s, e);
  const limited =
    !!reason ||
    !!step.wait ||
    e.awaitingAutomatic ||
    (state === "지연" && r?.automatic && auto);
  const target = plan(d, s, e);
  const diagnose = target?.action === "diagnose";
  async function check() {
    if (lock.current || (limited && !diagnose)) return;
    lock.current = true;
    setChecking(true);
    try {
      const saved = diagnose
        ? await execute(target)
        : await request<number>(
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
      setChecking(false);
      reload();
    }
  }
  return (
    <aside
      className="guide"
      data-result={handsOff(d, s, e) ? "주의" : state}
      aria-label="다음 조치"
    >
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
              value === "미확인"
                ? "미확인"
                : value === "부분"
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
        {route && Number.isFinite(e.used) && (
          <>
            {" "}
            · 오늘 경로 잔여{" "}
            <span className="quantity">
              {Math.max(0, route.dailyLimit - e.used)}회
            </span>
          </>
        )}
      </small>
      {reason && <p>{reason}</p>}
      {panel}
      {(!limited || diagnose || checking) && !outcome && (
        <div className="quickCheck">
          <button
            className="primary"
            onClick={check}
            aria-disabled={checking}
            aria-busy={checking}
          >
            {checking
              ? "확인 중…"
              : diagnose
                ? "지금 자동 진단"
                : "지금 한 번 확인"}
          </button>
          <small>
            경로 한도 1회 사용
            {diagnose
              ? " · 다음 예약 유지"
              : s.automatic && e.minutes > 0
                ? " · 다음 예약이 미뤄질 수 있습니다"
                : ""}
          </small>
        </div>
      )}
      <p role="status" className="checkOutcome">
        {checking && <span className="visuallyHidden">경로 확인 중</span>}
        {outcome}
        {savedId && r?.id === savedId && (
          <>
            {" "}
            {r.failure
              ? "같은 경로에서 다시 실패했습니다."
              : e.awaitingAutomatic
                ? "정상 응답을 받았습니다. 자동 복구 확인을 기다립니다."
                : verdict(r, goal) === "부분"
                  ? "일부만 수신해 정상 여부를 확인하지 못했습니다."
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
    </aside>
  );
}
