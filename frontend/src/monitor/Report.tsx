import { useRef, useState } from "react";
import { time, useData } from "../model";
import { Icon } from "../Records";
import { short, kinds, together } from "./shared";
import { stale, policyFor } from "./guidance";
import { handsOff, probeBusy } from "./outage";
import type { Data } from "./types";
import "./report.css";

type Report = {
  since: string;
  until: string;
  checks: number;
  unknown?: number;
  passed: number;
  partial: number;
  incidents: number;
  asleep?: number;
  recovered: number;
  meanRecoverySeconds: number | null;
  recent: {
    id: number;
    name: string;
    kind: string;
    failure: string;
    start: string;
    end: string | null;
    interrupted?: boolean;
    names?: string[];
    paths?: number;
  }[];
  actions: {
    id: number;
    name: string;
    firstStatus: number;
    at: string;
    result: "OK" | "PARTIAL" | "FAILED";
  }[];
};

const states: Record<string, string> = {
  STARTING: "시작 중",
  OK: "응답 정상",
  SUSPECT: "응답 재확인 중",
  SHARED: "두 점검기 모두 응답 없음 · Docker 상태를 먼저 확인하세요.",
  PAUSED: "관측 중지로 복구 보류 · 관측 설정을 확인하세요.",
  BLOCKED: "복구 조건 미확인 · MAPI 연결과 점검기 설정을 확인하세요.",
  RESTARTING: "재시작 후 응답 확인 중",
  RECOVERED: "재시작 후 응답 확인",
  FAILED: "재시작 후에도 응답 없음 · 점검기 로그를 확인하세요.",
  COOLDOWN: "재시작 후 1시간 대기 중 · 점검기 로그를 확인하세요.",
  UNKNOWN: "상태 수신 안 됨 · Docker에서 점검기 실행 여부를 확인하세요.",
};
export const attention = (state: string) =>
  !["OK", "STARTING", "RECOVERED"].includes(state);
// MAPI is still handling these itself.
const level = (state: string) =>
  probeBusy(state) ? "checking" : attention(state) ? "true" : "false";
export const title = (name: string) =>
  name === "stepnav" ? "StepNav" : "EAAI";
export const duration = (n: number | null) =>
  n === null
    ? "—"
    : n < 60
      ? n + "초"
      : n < 3600
        ? Math.round(n / 60) + "분"
        : Math.floor(n / 3600) + "시간 " + Math.floor((n % 3600) / 60) + "분";

// Group only fresh, comparable failures on distinct projects. This is advice,
// never an input to a restart decision.
function correlate(d: Data) {
  if (d.paused) return [];
  const groups = new Map<string, Map<number, string>>();
  const urgent = new Set<string>();
  for (const s of d.services) {
    if (s.state !== "ACTIVE" || !s.automatic) continue;
    for (const e of s.endpoints) {
      const r = e.latest;
      if (
        !r?.automatic ||
        !r.failure ||
        r.asleep ||
        !e.verified ||
        !e.minutes ||
        stale(e, s) ||
        !policyFor(d, s, e)?.automatic
      )
        continue;
      const age = Date.now() - Date.parse(r.at);
      if (!(age >= 0 && age <= 300000)) continue;
      const local = s.project.environment === "Local";
      let advice = "";
      if (["NETWORK_ERROR", "TIMEOUT"].includes(r.failure))
        advice = local
          ? "로컬 점검기와 Docker 연결을 먼저 확인하세요."
          : "인터넷 연결과 공통 네트워크 경로를 먼저 확인하세요.";
      else if (
        r.failure === "UNHEALTHY" &&
        d.sourceProbes?.includes(s.project.origin)
      )
        advice =
          d.sourceFaults?.[s.project.origin] === "CONFIG"
            ? "기관 장애가 아니에요. StepNav 점검기의 설정 파일(.env)과 API 키를 확인하세요."
            : "기관별 재점검 전에 StepNav 점검기와 마지막 갱신 시각을 확인하세요.";
      else if (!local && [502, 503, 504].includes(r.status ?? 0))
        advice = "같은 배포 환경이나 게이트웨이를 쓰는지 확인하세요.";
      if (!advice) continue;
      if (!groups.has(advice)) groups.set(advice, new Map());
      groups.get(advice)!.set(s.project.projectId, s.project.name);
      if (!handsOff(d, s, e)) urgent.add(advice);
    }
  }
  return [...groups]
    .filter(([, members]) => members.size > 1)
    .map(([advice, members]) => ({
      advice,
      names: [...members.values()].join(", "),
      urgent: urgent.has(advice),
    }));
}

export function ReportButton({ d }: { d: Data }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const groups = correlate(d);
  const alert = d.watches?.some((w) => attention(w.state)) || groups.length > 0;
  const urgent =
    d.watches?.some((w) => level(w.state) === "true") ||
    groups.some((g) => g.urgent);
  return (
    <>
      <button
        type="button"
        className="reportToggle"
        data-alert={urgent ? "true" : alert ? "checking" : "false"}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        {alert ? (
          <span
            aria-label={urgent ? "확인 필요" : "직접 조치할 항목 없음"}
            role="img"
          />
        ) : (
          <Icon name="report" />
        )}
        운영 보고서
      </button>
      <dialog
        ref={dialog}
        className="overviewDetail opsReport"
        aria-labelledby="report-title"
        onClose={() => setOpen(false)}
      >
        <form method="dialog">
          <button aria-label="닫기" className="closeButton">
            <Icon name="close" />
          </button>
        </form>
        <h2 id="report-title">운영 보고서</h2>
        {open && (
          <>
            {groups.map((g) => (
              <div
                role="alert"
                key={g.advice}
                className="reportAlert"
                data-urgent={g.urgent}
              >
                <strong>
                  최근 5분간 여러 프로젝트에서 비슷한 오류가 발생했어요.
                </strong>
                <p>{g.names}</p>
                <p>{g.advice}</p>
              </div>
            ))}
            {!!d.watches?.length && (
              <section className="probeHealth">
                <h3>로컬 점검기</h3>
                {d.watches.map((w) => (
                  <div key={w.name} data-alert={level(w.state)}>
                    <b>{title(w.name)}</b>
                    <span>{states[w.state]}</span>
                  </div>
                ))}
                <p>
                  점검기 자체의 응답만 확인해요. 기관 API 상태는 신호등에서
                  확인하세요.
                </p>
              </section>
            )}
            <ReportBody d={d} />
          </>
        )}
      </dialog>
    </>
  );
}

function ReportBody({ d }: { d: Data }) {
  const [days, setDays] = useState(1);
  const { data: r, error } = useData<Report>("monitor/report?days=" + days);
  const actions = r
    ? [
        ...r.actions.map((a) => ({
          at: a.at,
          id: a.id,
          name: a.name,
          detail:
            (a.firstStatus === 200
              ? "기관 재점검"
              : "HTTP " + a.firstStatus + " 재시도") +
            " · " +
            { OK: "성공", FAILED: "실패", PARTIAL: "부분 수신" }[a.result],
        })),
        ...(d.watches ?? []).flatMap((w) =>
          w.events
            .filter(
              (e) =>
                e.at * 1000 >= Date.parse(r.since) &&
                e.at * 1000 <= Date.parse(r.until),
            )
            .map((e) => ({
              at: new Date(e.at * 1000).toISOString(),
              id: 0,
              name: title(w.name) + " 점검기",
              detail: e.state === "OK" ? "응답 정상화" : states[e.state],
            })),
        ),
      ]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, 20)
    : [];
  return (
    <>
      <div role="group" aria-label="집계 기간" className="reportRange">
        {[1, 7].map((n) => (
          <button key={n} aria-pressed={n === days} onClick={() => setDays(n)}>
            {n === 1 ? "최근 24시간" : "최근 7일"}
          </button>
        ))}
      </div>
      {!r ? (
        <p role="status">{error || "점검 기록을 집계하고 있어요."}</p>
      ) : (
        <>
          <p>
            {time(r.since).slice(0, -3)} – {time(r.until).slice(0, -3)} KST
          </p>
          <dl className="reportStats">
            <div>
              <dt>자동 점검 성공률</dt>
              <dd>
                {r.checks
                  ? ((100 * r.passed) / r.checks).toFixed(2) + "%"
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>새 장애</dt>
              <dd>{r.incidents}건</dd>
            </div>
            <div>
              <dt>복구 확인</dt>
              <dd>{r.recovered}건</dd>
            </div>
            <div>
              <dt>평균 복구 시간</dt>
              <dd>{duration(r.meanRecoverySeconds)}</dd>
            </div>
          </dl>
          <p>
            자동 점검 {r.checks.toLocaleString()}회 중{" "}
            {r.passed.toLocaleString()}회 성공
            {!!r.unknown && " · 결과 미확인 " + r.unknown + "회 별도"}
            {r.partial > 0 && " · 부분 수신 " + r.partial + "회"}
            {!!r.asleep &&
              " · 맥 절전으로 끊긴 " + r.asleep + "건은 장애에서 제외"}
            . 실제 가동 시간과는 차이가 있어요.
          </p>
          <details>
            <summary>장애와 복구는 어떻게 세나요?</summary>
            <p>
              기간 안에 시작한 연속 실패를 한 건으로 세요. 같은 원인으로 추정한
              장애는 여러 경로에서 나도 한 건이에요. 첫 실패부터 모든 경로가
              자동 점검에 성공할 때까지의 시간을 복구가 확인된 건만 평균 내요.
              부분 수신과 수동 점검은 장애를 시작하거나 종료하지 않아요. 관측이
              중단되면 복구 여부가 미확인으로 남아요. 결과 미확인은 성공률에서
              빼고, 점검 결과가 비어 있는 장애는 평균 복구 시간에서도 제외해요.
              맥이 잠들면서 끊긴 점검은 장애로 세지 않아요. 맥이 깨어 있을 때도
              실패하면 그때부터 장애로 세요.
            </p>
          </details>
          <h3>최근 장애</h3>
          {!r.recent.length && <p>이 기간에 새로 감지한 장애가 없어요.</p>}
          {r.recent.map((i) => (
            <a key={i.id} className="reportLine" href={"#observation/" + i.id}>
              <span>
                <b>
                  {together(i.names ?? [i.name], i.paths)}
                  {(i.paths ?? 1) < 2 && " · " + kinds[i.kind]}
                </b>
                {short[i.failure] ?? i.failure} ·{" "}
                {i.end && i.interrupted
                  ? "복구 확인 · 소요 시간 미확인"
                  : i.end
                    ? duration(
                        Math.round(
                          (Date.parse(i.end) - Date.parse(i.start)) / 1000,
                        ),
                      ) + " 후 복구"
                    : "복구 미확인"}{" "}
                ↗
              </span>
              <time>{time(i.start).slice(0, -3)}</time>
            </a>
          ))}
          <h3>자동 조치와 점검기 기록</h3>
          {!actions.length && <p>이 기간에 기록된 조치가 없어요.</p>}
          {actions.map((a, i) => {
            const row = (
              <>
                <span>
                  <b>{a.name}</b>
                  {a.detail}
                  {a.id ? " ↗" : ""}
                </span>
                <time>{time(a.at).slice(0, -3)}</time>
              </>
            );
            return a.id ? (
              <a className="reportLine" key={i} href={"#observation/" + a.id}>
                {row}
              </a>
            ) : (
              <div className="reportLine" key={i}>
                {row}
              </div>
            );
          })}
        </>
      )}
    </>
  );
}
