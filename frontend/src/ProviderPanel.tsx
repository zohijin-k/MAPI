import { useState } from "react";
import { type Run, time } from "./model";

const causes: Record<string, string> = {
  "00": "정상 코드",
  "01": "게이트웨이 내부 오류입니다.",
  "04": "요청 방식과 기관 응답을 확인하세요.",
  "05": "기관과 게이트웨이 사이에 시간 초과가 발생했습니다.",
  "10": "요청 파라미터의 형식과 범위를 확인하세요.",
  "12": "서비스 경로와 제공 여부를 확인하세요.",
  "20": "인증키 설정과 서비스 이용 권한을 확인하세요.",
  "22": "기관의 일일 호출량을 초과했습니다.",
  "23": "기관의 초당 호출량을 초과했습니다.",
  "30": "등록되지 않은 인증키입니다. 발급 상태와 인코딩을 확인하세요.",
  "31": "인증키의 사용 기간을 확인하세요.",
  "29": "제공기관이 차단한 IP입니다.",
};
const meanings: Record<string, string> = {
  pageNo: "요청 페이지",
  numOfRows: "페이지당 건수",
  dataType: "요청 형식",
  _type: "요청 형식",
  gpsLati: "위도",
  gpsLong: "경도",
  nx: "격자 X",
  ny: "격자 Y",
  base_date: "발표일",
  base_time: "발표 시각 · KST",
};
export function ProviderPanel({ run }: { run: Run }) {
  const [params, show] = useState(false);
  const o = run.observation;
  const report = o.report;
  if (!report) return null;
  const { parameters, code, page, attempts, blockedUntil } = report;
  const requested = (parameters.dataType || parameters._type).toUpperCase();
  const parsed = o.format === "XML" || o.format === "JSON";
  const mismatch = parsed && requested !== o.format;
  return (
    <section className="provider-panel">
      <header>
        <h2>{report.provider}</h2>
        <button
          className="plain"
          aria-pressed={params}
          onClick={() => show(!params)}
        >
          {params ? "응답 요약" : "요청값"}
        </button>
      </header>
      <div className="provider-columns">
        {params ? (
          <div>
            <h3>요청 파라미터</h3>
            <dl>
              {Object.keys(meanings)
                .filter((key) => key in parameters)
                .map((key) => (
                  <div className="entry" key={key}>
                    <dt>
                      {meanings[key]} <code>{key}</code>
                    </dt>
                    <dd>
                      <code>{parameters[key]}</code>
                    </dd>
                  </div>
                ))}
            </dl>
          </div>
        ) : (
          <>
            <div>
              <h3>응답 규격</h3>
              <dl>
                <dt>요청 → 분석 형식</dt>
                <dd className={mismatch ? "mismatch" : undefined}>
                  {requested} → {parsed ? o.format : "분석 불가"}
                </dd>
                <dt>Content-Type</dt>
                <dd>
                  <code>{o.responseHeaders["Content-Type"] || "미수신"}</code>
                </dd>
                <dt>기관 결과 코드</dt>
                <dd>
                  <strong>{code ?? "미확인"}</strong>{" "}
                  {code && (causes[code] || "제공기관 문서를 확인하세요.")}
                </dd>
              </dl>
            </div>
            <div>
              <h3>페이지 정보</h3>
              {page ? (
                <>
                  <div className="page-count">
                    총 <strong>{page.totalCount.toLocaleString()}</strong>건
                  </div>
                  <p>
                    {page.pages
                      ? page.pageNo + " / " + page.pages + " 페이지"
                      : "빈 결과"}{" "}
                    · {page.received}건 수신
                  </p>
                  <p>
                    페이지당 {page.numOfRows}건 ·{" "}
                    {page.hasNext ? "다음 페이지 있음" : "다음 페이지 없음"}
                  </p>
                  {(String(page.pageNo) !== parameters.pageNo ||
                    String(page.numOfRows) !== parameters.numOfRows) && (
                    <p className="note">
                      기관이 요청과 다른 페이지 설정을 반환했습니다.
                    </p>
                  )}
                </>
              ) : (
                <p>확인 가능한 페이지 정보가 없습니다.</p>
              )}
            </div>
          </>
        )}
      </div>
      <div className="attempts">
        <h3>
          전송 {attempts.length}회 · 예산 {report.used}/{report.limit}
        </h3>
        {attempts.map((a, i) => (
          <span key={i}>
            {i ? "재시도" : "최초"} · {a.status ?? a.failure} · {a.durationMs}{" "}
            ms
          </span>
        ))}
        {blockedUntil && (
          <b>실행 당시 대기 종료 예정 · {time(blockedUntil)} KST</b>
        )}
      </div>
    </section>
  );
}
