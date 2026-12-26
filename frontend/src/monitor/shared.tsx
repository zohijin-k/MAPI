import { Selection } from "../Selection";
import type { ReactNode } from "react";
import { explain } from "../model";
import type { Data, Endpoint, Entry, Run } from "./types";
import { stale } from "./guidance";
import { handsOff } from "./outage";

export const kinds: Record<string, string> = {
  WEB: "배포 접근 상태",
  JSON: "공개 데이터",
  HEALTH: "상태 API",
  API_JSON: "JSON API",
};
export const errors: Record<string, string> = {
  ...explain,
  NETWORK_ERROR:
    "연결 실패 · 배포 상태와 허용한 호스트의 고정 IPv4를 확인하세요.",
  HTTP_ERROR: "HTTP 오류 · 응답 코드와 배포 경로를 확인하세요.",
  TIMEOUT: "시간 초과 · 서비스 응답 시간과 경로별 제한 시간을 확인하세요.",
  UNHEALTHY: "status가 UP, OK, HEALTHY 중 하나가 아닙니다.",
  INVALID_HTML: "비어 있거나 HTML 형식이 아닙니다.",
};
export const short: Record<string, string> = {
  TIMEOUT: "시간 초과",
  NETWORK_ERROR: "연결 오류",
  BODY_TOO_LARGE: "64 KiB 초과",
  INVALID_JSON: "잘못된 JSON",
  INVALID_HTML: "HTML 미확인",
  UNHEALTHY: "상태 이상",
  HTTP_ERROR: "HTTP 오류",
};
export function StatusTabs({ history = false }: { history?: boolean }) {
  return (
    <nav className="statusTabs" aria-label="모니터 보기">
      <a href="#overview" aria-current={!history ? "page" : undefined}>
        현재 상태
      </a>
      <a href="#observations" aria-current={history ? "page" : undefined}>
        관측 기록
      </a>
      <Selection />
    </nav>
  );
}
export function find(d: Data, r: Run) {
  const service = d.services.find((s) =>
    s.endpoints.some((e) => e.id === r.endpoint),
  )!;
  return {
    service,
    endpoint: service.endpoints.find((e) => e.id === r.endpoint)!,
  };
}
// History describes a single run. The dashboard also checks freshness and
// whether a manual success is still waiting for automatic confirmation.
// Paths that failed for one likely cause share a line.
export function together(names: string[], paths = names.length) {
  if (names.length > 2) return names[0] + " 외 " + (names.length - 1) + "곳";
  return (
    names.join(", ") + (paths > names.length ? " · 경로 " + paths + "개" : "")
  );
}
export function result(r: Run | null) {
  if (!r || r.runState === "UNKNOWN") return "미확인";
  if (r.failure)
    return r.failure === "BODY_TOO_LARGE" || r.asleep ? "주의" : "실패";
  return r.changed || r.scopeChanged || r.attempts > 1 ? "주의" : "정상";
}
export function state(d: Data, s: Entry, e?: Endpoint) {
  if (s.state !== "ACTIVE") return s.state === "ARCHIVED" ? "보관" : "일시중지";
  if (!e) return "미확인";
  if (e.latest?.failure) return handsOff(d, s, e) ? "주의" : result(e.latest);
  if (e.latest?.runState === "UNKNOWN") return "미확인";
  return e.awaitingAutomatic || stale(e, s) ? "주의" : result(e.latest);
}
export function Dot({ text }: { text: string }) {
  return (
    <span className="signal" data-state={text}>
      {text}
    </span>
  );
}
export function outcome(r: Run) {
  if (r.runState === "UNKNOWN")
    return "결과 미확인 · 재시도 예약 " + (r.attempts - 1) + "회";
  return [
    r.status && "HTTP " + r.status,
    r.failure && (short[r.failure] || r.failure),
    r.asleep && "맥 절전으로 추정",
    r.ms + " ms",
    !r.complete && !r.failure && "부분 수신",
    r.changed && "구조 변화",
    r.scopeChanged && "분석 범위 변화",
    r.attempts > 1 && "재시도",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="opEmpty">{children}</div>;
}
export function projects(services: Entry[]) {
  const groups = new Map<number, Entry[]>();
  for (const s of services) {
    const id = s.project.projectId;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(s);
  }
  return [...groups.values()];
}
export function targets(entries: Entry[]) {
  const order = ["WEB", "JSON", "HEALTH", "API_JSON"];
  return entries
    .flatMap((s) => s.endpoints.map((e) => ({ s, e })))
    .sort((a, b) => order.indexOf(a.e.kind) - order.indexOf(b.e.kind));
}
