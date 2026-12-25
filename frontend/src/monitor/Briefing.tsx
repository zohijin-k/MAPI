import { useState } from "react";
import { time, useData } from "../model";
import { attention, duration, title } from "./Report";
import { categories, stale, verdict } from "./guidance";
import { short, targets, together } from "./shared";
import {
  AGENCY,
  agencyDown,
  handsOff,
  misconfigured,
  probeBusy,
  verifying,
} from "./outage";
import type { Data } from "./types";
import "./briefing.css";

type Event = {
  names: string[];
  paths: number;
  kind: string;
  failure: string;
  status: number | null;
  cause: string;
  start: string;
  end: string | null;
  resolution: string | null;
  momentary: boolean;
  interrupted: boolean;
  run: number;
  reason?: string | null;
};
type Summary = {
  since: string;
  until: string;
  incidents: number;
  unassisted: number;
  momentary: number;
  carried: number;
  asleep?: number;
  repaired: number;
  events: Event[];
  slow: {
    endpoint: number;
    name: string;
    kind: string;
    count: number;
    worstMs: number;
    at: string;
    run: number;
  }[];
  repairs: {
    at: string;
    type: string;
    name: string;
    result: string;
    run: number | null;
  }[];
  gapMinutes: number | null;
  gaps: { from: string; to: string }[];
};
type Tone = "ok" | "warn" | "bad" | "off";
type Row = {
  name: string;
  text: string;
  outcome: string;
  tone: Tone;
  at: string;
  run: number | null;
};

const label: Record<string, string> = {
  WEB: "웹",
  HEALTH: "상태 API",
  JSON: "공개 데이터",
  API_JSON: "JSON API",
};
const seconds = (from: string, to: string) =>
  Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

type Paths = ReturnType<typeof targets>;
type Now = "failed" | "verifying" | "resuming" | "waiting" | "slow" | "ok";
function current(d: Data, { s, e }: Paths[number]): Now {
  const r = e.latest;
  // After sleep every reading is old and already due. That is not an outage.
  if (!r || stale(e, s))
    return e.due && Date.parse(e.due) <= Date.now() ? "resuming" : "waiting";
  if (verifying(d, s, e)) return "verifying";
  if (e.awaitingAutomatic) return "waiting";
  const goal = categories.find((c) => c.kind === e.kind)!.goal;
  const state = verdict(r, goal);
  if (state === "실패") return "failed";
  if (state === "지연") return "slow";
  return state === "정상" ? "ok" : "waiting";
}

function failedNow({ s, e }: Paths[number]) {
  const goal = categories.find((c) => c.kind === e.kind)?.goal;
  return (
    !!e.latest && !!goal && !stale(e, s) && verdict(e.latest, goal) === "실패"
  );
}
// Shown at the top even when the briefing is closed.
function AgencyNote({ d, paths }: { d: Data; paths: Paths }) {
  const down = paths.filter(({ s, e }) => agencyDown(d, s, e));
  if (!down.length) return null;
  const last = down
    .map(({ e }) => e.latest!.at)
    .sort()
    .at(-1)!;
  return (
    <p className="agencyNote">
      {down.map(({ s, e }, i) => (
        <span key={e.id}>
          {i > 0 && ", "}
          <a className="link" href={"#service/" + s.id}>
            {s.project.name}
          </a>
        </span>
      ))}{" "}
      · {AGENCY} ({time(last)} 확인)
    </p>
  );
}

function headline(d: Data, paths: Paths, manual: Paths, offline: boolean) {
  const count = (state: Now) =>
    paths.filter((path) => current(d, path) === state).length;
  if (offline)
    return {
      tone: "off" as Tone,
      text: "지금 상태를 불러오지 못했어요",
      action: "MAPI 연결을 확인한 뒤 새로고침하세요.",
    };
  if (d.paused)
    return {
      tone: "off" as Tone,
      text: "자동 관측이 멈춰 있어요",
      action: "전체 재개를 누르면 다시 점검해요.",
    };
  const probes = (d.watches ?? []).filter(
    (w) => attention(w.state) && !probeBusy(w.state),
  );
  const agency = paths.filter(
    (path) => current(d, path) === "failed" && agencyDown(d, path.s, path.e),
  ).length;
  const failed = count("failed") - agency;
  const config = paths.filter(
    (path) => current(d, path) === "failed" && misconfigured(d, path.s, path.e),
  ).length;
  if (failed && config === failed && !probes.length)
    return {
      tone: "bad" as Tone,
      text: "점검기 설정 확인이 필요해요 · 경로 " + config + "개",
      action:
        "기관 장애가 아니에요. 빨간 신호등을 누르면 고칠 곳을 볼 수 있어요.",
    };
  if (failed || probes.length) {
    const parts = [
      failed && "경로 " + failed + "개",
      probes.length && probes.map((w) => title(w.name)).join("·") + " 점검기",
    ].filter(Boolean);
    return {
      tone: "bad" as Tone,
      text: parts.join("와 ") + " 확인이 필요해요",
      action: failed
        ? "아래 빨간 신호등을 눌러 다음 조치를 확인하세요."
        : "운영 보고서에서 점검기 상태를 확인하세요.",
    };
  }
  const checking = count("verifying");
  if (checking)
    return {
      tone: "warn" as Tone,
      text: "MAPI가 경로 " + checking + "개를 다시 확인하고 있어요",
      action:
        "지금 직접 조치할 항목은 없어요. 계속 실패하면 빨간색으로 바꿔 알려 드려요.",
    };
  if (agency)
    return {
      tone: "warn" as Tone,
      text: "기관 장애 " + agency + "곳 · 다른 자동 점검에는 실패가 없어요",
      action: "기관이 복구되면 다음 자동 점검에서 확인해요.",
    };
  const resuming = count("resuming");
  if (resuming)
    return {
      tone: "warn" as Tone,
      text: "멈췄던 점검을 다시 하고 있어요 · " + resuming + "개 남음",
      action: "끝나면 결과를 자동으로 보여 드려요.",
    };
  const waiting = count("waiting");
  if (waiting)
    return {
      tone: "warn" as Tone,
      text: "경로 " + waiting + "개는 결과를 기다리고 있어요",
      action: "다음 자동 점검에서 다시 확인해요.",
    };
  const slow = count("slow");
  if (slow)
    return {
      tone: "warn" as Tone,
      text: "경로 " + slow + "개의 응답이 느려요",
      action: "지금 직접 조치할 항목은 없어요.",
    };
  const broken = manual.filter((path) => failedNow(path));
  const outside = broken.filter(({ s, e }) => agencyDown(d, s, e)).length;
  if (broken.length > outside)
    return {
      tone: "warn" as Tone,
      text:
        "자동 점검은 정상이에요 · 수동 점검 " +
        (broken.length - outside) +
        "개 확인이 필요해요",
      action: "위쪽 수동 점검에서 실패한 경로를 확인하세요.",
    };
  if (outside)
    return {
      tone: "ok" as Tone,
      text: "자동 점검은 모두 정상이에요 · 기관 장애 " + outside + "곳",
      action: "직접 조치할 항목이 없어요.",
    };
  return {
    tone: "ok" as Tone,
    text: "지금 모든 자동 점검이 정상이에요",
    action: "직접 조치할 항목이 없어요.",
  };
}

const shared: Record<string, string> = {
  SHARED_NETWORK: "동시에 연결 실패 · 인터넷 연결 문제로 추정",
  SHARED_PROBE: "동시에 상태 이상 · 공통 점검기 문제로 추정",
  LOCAL_RUNTIME: "동시에 연결 실패 · 로컬 환경 문제로 추정",
};
// Saved by the companion while the source was failing.
const reasons: Record<string, string> = {
  HTTP: "기관이 오류로 응답",
  NETWORK: "기관과 연결 실패",
  AUTH: "기관 인증 거부",
  LIMIT: "기관 호출 제한",
  FORMAT: "기관 응답에 필수 항목 없음",
  CONFIG: "점검기 설정 문제",
};
function outcome(e: Event) {
  if (!e.end) return "진행 중";
  if (e.momentary) return "다시 확인하니 정상";
  const took = e.interrupted ? "" : duration(seconds(e.start, e.end)) + " 뒤 ";
  return (
    took +
    ({
      UNASSISTED: "스스로 정상화",
      SOURCE_REFRESH: "기관 재점검으로 복구",
      PROBE_RESTART: "점검기 재시작으로 복구",
    }[e.resolution!] ?? "정상화")
  );
}

// An open incident needs a person unless every failing path behind it is waived.
function openTone(d: Data, names: string[], paths: Paths): Tone {
  const failing = paths.filter(
    (path) => names.includes(path.s.project.name) && failedNow(path),
  );
  return failing.length && failing.every(({ s, e }) => handsOff(d, s, e))
    ? "warn"
    : "bad";
}

function rows(d: Data, b: Summary, paths: Paths): Row[] {
  const events = b.events.map((e): Row => {
    const others = e.names.length > 1;
    return {
      name: together(e.names, e.paths),
      text:
        (reasons[e.reason!] &&
          (others ? "동시에 " : "") + reasons[e.reason!]) ||
        (others && shared[e.cause]) ||
        label[e.kind] +
          " " +
          (e.failure === "HTTP_ERROR" && e.status
            ? "HTTP " + e.status
            : (short[e.failure] ?? "실패")),
      outcome: outcome(e),
      tone: e.end ? "ok" : openTone(d, e.names, paths),
      at: e.start,
      run: e.run,
    };
  });
  const repairs = b.repairs.map((r): Row => {
    const ok = r.result === "OK";
    return r.type === "PROBE_RESTART"
      ? {
          name: title(r.name) + " 점검기",
          text: "응답 없음",
          outcome: ok ? "자동 재시작 후 검증 통과" : "재시작 후에도 응답 없음",
          tone: ok ? "ok" : "bad",
          at: r.at,
          run: null,
        }
      : {
          name: r.name,
          text: "오래된 기관 정보",
          outcome: ok ? "자동 갱신 후 정상" : "자동 갱신 후에도 실패",
          tone: ok ? "ok" : "warn",
          at: r.at,
          run: r.run,
        };
  });
  const slow = b.slow.map((r): Row => {
    const path = paths.find(({ e }) => e.id === r.endpoint);
    const now = path && current(d, path);
    return {
      name: r.name,
      text:
        label[r.kind] +
        " 응답 지연 " +
        r.count +
        "회 · 최대 " +
        r.worstMs.toLocaleString("ko-KR") +
        " ms",
      outcome:
        now === "ok"
          ? "지금은 정상"
          : now === "slow"
            ? "지금도 느림"
            : now === "failed"
              ? "지금은 실패"
              : "다시 확인 중",
      tone:
        now === "ok"
          ? "ok"
          : now === "failed" && !handsOff(d, path!.s, path!.e)
            ? "bad"
            : "warn",
      at: r.at,
      run: r.run,
    };
  });
  // Unresolved first, then outages and repairs, then slow responses.
  const rank = (r: Row) => Number(r.outcome !== "진행 중");
  return [
    ...[...events, ...repairs].sort(
      (a, b) => rank(a) - rank(b) || Date.parse(b.at) - Date.parse(a.at),
    ),
    ...slow,
  ];
}

// Opens by itself once a day until it is closed.
const key = "mapiBriefingClosed";
function closedOn() {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
const visible = 5;
export function Briefing({
  d,
  paths,
  manual,
  offline,
}: {
  d: Data;
  paths: Paths;
  manual: Paths;
  offline: boolean;
}) {
  // Refetch only when an automatic result arrives. The server ignores this value.
  const latest = Math.max(0, ...paths.map(({ e }) => e.latest?.id ?? 0));
  const { data, error, previous } = useData<Summary>(
    "monitor/briefing?after=" + latest,
  );
  const b = data ?? previous;
  const [closed, close] = useState(closedOn);
  const now = headline(d, paths, manual, offline);
  const items = b ? rows(d, b, paths) : [];
  const gap = b?.gaps.reduce((sum, g) => sum + seconds(g.from, g.to), 0) ?? 0;
  const more = items.length > 0 || gap > 0;
  const open = more && closed !== today();
  function toggle() {
    close(open ? today() : null);
    try {
      if (open) localStorage.setItem(key, today());
      else localStorage.removeItem(key);
    } catch {
      // The choice still holds until the page is closed.
    }
  }
  const facts = b && [
    b.incidents ? "새 장애 " + b.incidents + "건" : "새 장애 없음",
    b.incidents > 0 && "스스로 정상화 " + b.unassisted + "건",
    b.incidents + b.repairs.length > 0 && "MAPI가 복구 " + b.repaired + "건",
    b.carried > 0 && "이전부터 이어진 장애 " + b.carried + "건",
    !!b.asleep && "맥 절전으로 끊긴 점검 " + b.asleep + "건 제외",
    gap > 0 && "점검 공백 " + duration(gap),
  ];
  return (
    <section
      className="briefing"
      aria-label="지난 24시간 브리핑"
      data-tone={now.tone}
      data-open={open}
    >
      <header>
        <div>
          <h2>{now.text}</h2>
          {!offline && !d.paused && (
            <AgencyNote d={d} paths={[...paths, ...manual]} />
          )}
          <p>
            {facts
              ? "지난 24시간 · " + facts.filter(Boolean).join(" · ")
              : error
                ? "지난 24시간 기록을 불러오지 못했어요."
                : "지난 24시간 기록을 정리하고 있어요."}
          </p>
        </div>
        {more && (
          <button type="button" aria-expanded={open} onClick={toggle}>
            {open ? "접기" : "자세히"}
          </button>
        )}
      </header>
      {open && b && (
        <>
          {items.length > 0 && (
            <ul>
              {items.slice(0, visible).map((r, i) => {
                const line = (
                  <>
                    <b>{r.name}</b>
                    <span>{r.text}</span>
                    <strong data-tone={r.tone}>{r.outcome}</strong>
                    <time dateTime={r.at}>{time(r.at).slice(0, -3)}</time>
                  </>
                );
                return (
                  <li key={i}>
                    {r.run ? (
                      <a href={"#observation/" + r.run}>{line}</a>
                    ) : (
                      <div>{line}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {gap > 0 && (
            <p className="briefingGap">
              {b.gapMinutes}분 넘게 점검하지 못한 구간이 {b.gaps.length}번
              있었어요. 맥이 잠들었거나 MAPI가 멈춘 시간일 수 있고, 그사이의
              장애는 알 수 없어요.
            </p>
          )}
          <footer>
            <strong>{now.action}</strong>
            {items.length > visible && (
              <span>
                외 {items.length - visible}건은 관측 기록에서 볼 수 있어요.
              </span>
            )}
            {b.unassisted > 0 && (
              <small>스스로 정상화에는 직접 고친 경우도 포함돼요.</small>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
