import type { Data, Endpoint, Entry } from "./types";
import { checkPolicy, stale } from "./guidance";

const explanations: Record<string, string> = {
  AUTH: "인증이 거부됐어요. 기관 API 키와 사용 승인을 확인하세요.",
  LIMIT: "기관 호출 제한 중입니다. 다음 갱신을 기다리세요.",
  NETWORK: "기관 서버와 연결되지 않았습니다.",
  FORMAT: "기관 응답의 필수 항목을 확인하지 못했습니다.",
  HTTP: "기관이 오류를 반환했습니다.",
  STALE: "점검 기록의 유효 시간이 지났습니다.",
};
// Ports are fixed in OPERATIONS.md.
export function probeName(origin: string) {
  if (/^http:\/\/127\.0\.0\.1:1870[1-4]$/.test(origin)) return "stepnav";
  if (/^http:\/\/127\.0\.0\.1:1871[1-5]$/.test(origin)) return "eaai";
  return "";
}
export function explain(reason: string, origin = "") {
  if (reason !== "CONFIG") return explanations[reason];
  const names: Record<string, string> = { stepnav: "StepNav", eaai: "EAAI" };
  const folder = names[probeName(origin)];
  return (
    "기관 장애가 아니에요. 점검기가 설정 파일(.env)이나 API 키를 찾지 못했어요. " +
    (folder ? folder + " 폴더와 " : "") +
    ".env가 그대로 있는지, 키가 채워져 있는지 확인하세요."
  );
}

// The companion's saved reason only explains a failure that MAPI itself saw.
export function fault(d: Data, s: Entry, e: Endpoint) {
  return s.state === "ACTIVE" &&
    s.project.environment === "Local" &&
    e.kind === "HEALTH" &&
    e.path === "/api/health" &&
    e.latest?.failure === "UNHEALTHY" &&
    !stale(e, s)
    ? d.sourceFaults?.[s.project.origin]
    : undefined;
}
export const AGENCY =
  "기관 서버가 오류를 반환했어요. 키나 설정 문제가 아닌 것으로 보여 직접 조치할 항목은 없어요.";
// Replaces the raw failure code where one line has to explain it.
export function faultText(d: Data, s: Entry, e: Endpoint) {
  const reason = fault(d, s, e);
  if (reason === "HTTP") return "기관 장애로 보여요. " + AGENCY;
  return reason && explain(reason, s.project.origin);
}
// A configuration problem stops the companion before it contacts the provider.
export const misconfigured = (d: Data, s: Entry, e: Endpoint) =>
  fault(d, s, e) === "CONFIG";
// Only an error answered by the provider counts. A failed connection could
// also be this Mac's network, so it is never blamed on the provider.
export const agencyDown = (d: Data, s: Entry, e: Endpoint) =>
  fault(d, s, e) === "HTTP";

// The companion's watcher is rechecking it or has just restarted it.
export const probeBusy = (state: string) =>
  ["SUSPECT", "RESTARTING"].includes(state);
// MAPI still owns this failure: a recheck is booked, the Mac's sleep cut the
// check off, or the local companion behind the path is being rechecked.
// Nobody has to act until that ends.
export function verifying(d: Data, s: Entry, e: Endpoint) {
  const failure = e.latest?.failure;
  if (
    !failure ||
    failure === "BODY_TOO_LARGE" ||
    stale(e, s) ||
    !checkPolicy(d, s, e).auto
  )
    return false;
  if (e.failureCheckPending || e.failureRecheckAt || e.latest?.asleep)
    return true;
  const probe = probeName(s.project.origin);
  return (
    ["NETWORK_ERROR", "TIMEOUT"].includes(failure) &&
    !!d.watches?.some((w) => w.name === probe && probeBusy(w.state))
  );
}
// Red is reserved for failures that need a person. These stay yellow.
export const handsOff = (d: Data, s: Entry, e: Endpoint) =>
  verifying(d, s, e) || agencyDown(d, s, e);
