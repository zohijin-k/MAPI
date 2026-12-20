import { useEffect, useState } from "react";
export type Catalog = {
  projects: Record<string, string>;
  targets: Record<string, string>;
  previews: Record<string, Record<string, string>>;
};
export type Parameters = {
  pageNo: number | null;
  numOfRows: number | null;
  type: string | null;
};
export type Api = {
  id: number;
  name: string;
  description: string | null;
  documentationUrl: string | null;
  method: string;
  target: string | null;
  parameters: Parameters;
};
export type TreeNode = {
  parent: number | null;
  index: number | null;
  field: string | null;
  type: string;
  length: number | null;
};
export type Run = {
  id: number;
  apiId: number;
  active?: boolean;
  method: string;
  requestedAt: string;
  respondedAt: string | null;
  externalStatus: number | null;
  durationMs: number;
  success: boolean;
  failure: string | null;
  observation: {
    report?: {
      provider: string;
      parameters: Record<string, string>;
      code: string | null;
      page: {
        pageNo: number;
        numOfRows: number;
        totalCount: number;
        pages: number;
        received: number;
        hasNext: boolean;
      } | null;
      attempts: {
        status: number | null;
        failure: string | null;
        durationMs: number;
      }[];
      used: number;
      limit: number;
      blockedUntil: string | null;
    } | null;
    requestHeaders: Record<string, string>;
    responseHeaders: Record<string, string>;
    shape: { nodes: TreeNode[]; truncated: boolean } | null;
    requestUrl: string | null;
    target: string | null;
    apiName: string | null;
    format: string | null;
    bytesRead: number;
    bodyComplete: boolean;
  };
};
export type Diff = {
  before: Run;
  after: Run;
  durationDeltaMs: number;
  bytesDelta: number | null;
  coverage: string;
  changes: { path: string; kind: string; before: string[]; after: string[] }[];
};
export const labels: Record<string, string> = {
  tago: "국토교통부 · 주변 버스정류소",
  kma: "기상청 · 초단기실황",
  stations: "기상 관측",
  ok: "중첩 JSON",
  array: "배열",
  delay: "지연 응답",
  slow: "시간 초과",
  quota: "429 호출 한도",
  server: "500 서버 오류",
  invalid: "400 잘못된 요청",
  business: "200 업무 오류",
  bad: "잘못된 JSON",
  text: "일반 텍스트",
  xml: "XML 응답",
  redirect: "302 리다이렉트",
  drip: "본문 수신 지연",
  broken: "연결 끊김",
  large: "크기 초과",
  protocol: "비정상 상태",
  empty: "빈 본문",
  missing: "404 경로 없음",
  limit: "64 KiB 경계",
  error: "503 서비스 중지",
};
export const explain: Record<string, string> = {
  UNHEALTHY: "상태 응답이 정상 범위를 벗어났습니다.",
  TIMEOUT: "제한 시간 안에 수신을 마치지 못했습니다.",
  NETWORK_ERROR: "연결이 끊겼거나 올바른 HTTP 응답을 받지 못했습니다.",
  HTTP_ERROR: "대상 서버가 2xx 외의 상태를 반환했습니다.",
  BODY_TOO_LARGE: "64 KiB를 넘어 수신을 중단했습니다.",
  INVALID_JSON: "본문이 비어 있거나 유효한 JSON이 아닙니다.",
  INVALID_XML:
    "안전하게 읽을 수 없는 XML입니다. 문법, 외부 참조, 중복 요소와 문서 한도를 확인하세요.",
  INVALID_ENVELOPE: "기관 응답에서 유효한 결과 코드를 찾지 못했습니다.",
  INVALID_PAGE:
    "결과 코드가 정상이지만 페이지 정보와 목록 건수를 확인할 수 없습니다.",
  API_ERROR:
    "기관에서 업무 오류를 반환했습니다. 결과 코드와 요청 조건을 확인하세요.",
  UNSUPPORTED_XML:
    "XML로 추정됩니다. 외부 엔티티를 읽지 않고 분석을 중단했습니다.",
};
export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const r = await fetch("/api/" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    const message =
      err.code === "EXECUTION_SAVE_FAILED"
        ? "전송을 시도했지만 이력 저장을 확인하지 못했습니다. 예산이 차감됐을 수 있습니다. 재전송 전에 이력을 확인하세요."
        : r.status >= 500
          ? "처리 결과를 확인할 수 없습니다. 다시 보내기 전에 테스트 기록을 확인하세요."
          : r.status === 404
            ? "저장된 항목을 찾을 수 없습니다."
            : r.status === 422
              ? "실행 가능한 GET 대상을 선택하세요."
              : r.status === 409 || r.status === 429
                ? err.code === "REQUEST_REJECTED"
                  ? err.message
                  : "변경 사항을 새로고침해 주세요."
                : r.status === 400
                  ? "입력값, 허용된 파라미터와 인증정보·연락처 포함 여부를 확인하세요."
                  : "요청을 처리하지 못했습니다.";
    throw new Error(
      `${r.status} · ${message}` +
        (r.headers.has("X-Request-Id")
          ? ` (요청 ${r.headers.get("X-Request-Id")})`
          : ""),
    );
  }
  if (r.status === 204) return undefined as T;
  const data = await r.json();
  if (r.headers.has("X-Api-Active"))
    data.active = r.headers.get("X-Api-Active") === "true";
  return data;
}
export function useData<T>(path: string, enabled = true) {
  const [state, set] = useState<{ path: string; data?: T; error?: string }>({
    path,
  });
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    request<T>(path)
      .then((data) => {
        if (active) set({ path, data });
      })
      .catch((e) => {
        if (active) set({ path, error: e.message });
      });
    return () => {
      active = false;
    };
  }, [path, enabled]);
  const current = state.path === path;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    previous: enabled && !current ? state.data : undefined,
  };
}
export function time(utc: string) {
  return new Date(utc)
    .toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })
    .slice(5);
}
export function size(run: Run) {
  return (
    run.observation.bytesRead.toLocaleString() +
    " B" +
    (run.observation.bodyComplete ? "" : " (부분)")
  );
}
export function name(run: Run) {
  return run.observation.apiName || "API #" + run.apiId;
}
export function url(
  base: string,
  values: Parameters,
  preview?: Record<string, string>,
) {
  if (preview) {
    const query = new URLSearchParams(preview);
    query.set("pageNo", String(values.pageNo ?? preview.pageNo));
    query.set("numOfRows", String(values.numOfRows ?? preview.numOfRows));
    if (values.type) {
      if (query.has("dataType"))
        query.set("dataType", values.type.toUpperCase());
      else query.set("_type", values.type);
    }
    return base + "?" + query;
  }
  const query = new URLSearchParams();
  if (values.pageNo != null) query.set("pageNo", String(values.pageNo));
  if (values.numOfRows != null)
    query.set("numOfRows", String(values.numOfRows));
  if (values.type) query.set("_type", values.type);
  return base + (query.size ? "?" + query : "");
}
