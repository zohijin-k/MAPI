import { useState, type FormEvent } from "react";
import {
  type Api,
  type Parameters,
  type Catalog,
  type Run,
  labels,
  url,
  useData,
  request,
} from "./model";
import { Empty, Pager, Title, Wait, useCapacity } from "./shared";
import { History } from "./History";

export function Library({ catalog }: { catalog: Catalog }) {
  const [offset, set] = useState(0);
  const [slot, capacity] = useCapacity();
  const page = Math.floor(offset / capacity);
  const { data, error } = useData<Api[]>(`apis?page=${page}&size=${capacity}`);
  return (
    <>
      <Title
        title="API 라이브러리"
        sub="API의 설정을 관리하고 요청을 실행하세요."
      />
      <section className="list catalog">
        <div className="slot" ref={slot}>
          {!data ? (
            <Wait error={error} />
          ) : (
            <>
              {!data.length ? (
                <Empty>등록한 API가 없습니다.</Empty>
              ) : (
                <div className="scroll">
                  <table className="library">
                    <thead>
                      <tr>
                        <th>서비스명</th>
                        <th>메서드</th>
                        <th>엔드포인트</th>
                        <th>작업</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {data.map((a) => (
                        <tr key={a.id}>
                          <td>
                            <a className="rowName" href={"#api/" + a.id}>
                              {a.name}
                            </a>
                            {a.description && (
                              <p title={a.description}>{a.description}</p>
                            )}
                          </td>
                          <td>
                            <code className="method">{a.method}</code>
                          </td>
                          <td>
                            <span
                              className="endpoint"
                              title={catalog.targets[a.target || ""]}
                            >
                              {labels[a.target || ""] || a.target || "미설정"}
                            </span>
                          </td>
                          <td>
                            <div className="actions">
                              <a href={"#edit/" + a.id} className="button">
                                수정
                              </a>
                              <a href={"#execute/" + a.id} className="button">
                                실행
                              </a>
                            </div>
                          </td>
                          <td>
                            <a
                              className="link"
                              aria-label={a.name + " 상세"}
                              href={"#api/" + a.id}
                            >
                              상세
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
        <div className="list-foot">
          <Pager
            page={page}
            more={data?.length === capacity}
            set={(n) => set(n * capacity)}
          />
        </div>
      </section>
    </>
  );
}

function Fields({
  values,
  set,
  execution = false,
  target,
}: {
  values: Parameters;
  set: (p: Parameters) => void;
  execution?: boolean;
  target?: string | null;
}) {
  return (
    <div className="fields">
      {(["pageNo", "numOfRows"] as const).map((key, i) =>
        execution && values[key] === null ? null : (
          <label key={key}>
            <span>
              <span className="param-name">{key} · </span>
              {i ? "페이지당 건수" : "페이지 번호"}
            </span>
            <input
              type="number"
              required={execution}
              min={1}
              max={i ? 100 : 10000}
              placeholder={i ? "1~100" : "1~10000"}
              value={values[key] ?? ""}
              onChange={(e) =>
                set({
                  ...values,
                  [key]:
                    e.target.value === ""
                      ? execution
                        ? ""
                        : null
                      : Number(e.target.value),
                })
              }
            />
          </label>
        ),
      )}
      {(!execution || values.type) && (
        <label>
          <span>
            <span className="param-name">
              {target === "kma" ? "dataType" : "_type"} ·{" "}
            </span>
            응답 형식
          </span>
          <select
            value={values.type || ""}
            onChange={(e) => set({ ...values, type: e.target.value || null })}
          >
            {!execution && <option value="">사용 안 함</option>}
            <option value="json">JSON</option>
            <option value="xml">XML</option>
          </select>
        </label>
      )}
    </div>
  );
}
const defaults: Parameters = { pageNo: null, numOfRows: null, type: null };
function EndpointOptions({ catalog }: { catalog: Catalog }) {
  const groups: [string, string[]][] = [
    [catalog.demo ? "기관별 실습" : "기관 API", []],
    [catalog.demo ? "응답 구조" : "허용된 대상", []],
    ["오류와 경계 조건", []],
  ];
  const scenarios = new Set(["stations", "ok", "array", "xml", "text"]);
  for (const key of Object.keys(catalog.targets)) {
    const index = catalog.previews[key]
      ? 0
      : !catalog.demo || scenarios.has(key)
        ? 1
        : 2;
    groups[index][1].push(key);
  }
  return groups.map(([label, keys]) => {
    if (!keys.length) return null;
    return (
      <optgroup label={label} key={label}>
        {keys
          .sort((a, b) => (labels[a] || a).localeCompare(labels[b] || b, "ko"))
          .map((key) => (
            <option value={key} key={key}>
              {labels[key] ? labels[key] + " · " + key : key}
            </option>
          ))}
      </optgroup>
    );
  });
}
export function Editor({
  api,
  catalog,
  preset,
}: {
  api?: Api;
  catalog: Catalog;
  preset?: string;
}) {
  const lesson = preset && catalog.targets[preset] ? preset : "";
  const [parameters, set] = useState<Parameters>(
    api?.parameters ||
      (lesson
        ? {
            pageNo: lesson === "stations" ? 1 : lesson === "tago" ? 4 : 5,
            numOfRows: 2,
            type: "json",
          }
        : defaults),
  );
  const [target, choose] = useState(api?.target || lesson);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    wait(true);
    fail("");
    try {
      const result = await request<Api>(
        api ? "apis/" + api.id : "apis",
        api ? "PUT" : "POST",
        {
          name: data.get("name"),
          description: data.get("description") || null,
          method: data.get("method"),
          documentationUrl: data.get("documentationUrl") || null,
          target: target || null,
          parameters,
        },
      );
      location.hash = "api/" + result.id;
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Title
        title={api ? "API 수정" : "API 등록"}
        sub="이름과 설정은 저장됩니다. 키와 개인정보는 입력하지 마세요."
      />
      <form className="editor" onSubmit={save} autoComplete="off">
        <section className="stack">
          <h2>기본 정보</h2>
          <div className="fields">
            <label>
              서비스명
              <input
                name="name"
                required
                maxLength={100}
                defaultValue={api?.name || (lesson ? labels[lesson] : "")}
                placeholder="예) 지역 기상 관측"
              />
            </label>
            <label>
              요청 방식
              <select name="method" defaultValue={api?.method}>
                {[
                  "GET",
                  "POST",
                  "PUT",
                  "PATCH",
                  "DELETE",
                  "HEAD",
                  "OPTIONS",
                ].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            설명
            <input
              name="description"
              maxLength={400}
              defaultValue={api?.description || ""}
              placeholder="API 용도와 응답 내용"
            />
          </label>
          <label>
            문서 URL
            <input
              name="documentationUrl"
              type="url"
              pattern="https://[^?#@]+"
              maxLength={512}
              defaultValue={api?.documentationUrl || ""}
              placeholder="https://example.org/docs"
            />
          </label>
        </section>
        <section className="stack">
          <h2>요청 설정</h2>
          <label>
            엔드포인트
            <select
              name="target"
              value={target}
              onChange={(e) => {
                const value = e.target.value;
                choose(value);
                if (catalog.previews[value])
                  set({
                    pageNo: parameters.pageNo ?? 1,
                    numOfRows: parameters.numOfRows ?? (catalog.demo ? 2 : 10),
                    type: parameters.type ?? "json",
                  });
              }}
            >
              <option value="">미설정 · 등록만 하기</option>
              <EndpointOptions catalog={catalog} />
            </select>
          </label>
          <p>
            {catalog.targets[target] ||
              "서버가 허용한 대상의 GET만 실행할 수 있습니다."}
          </p>
          <h3>쿼리 파라미터</h3>
          <p>
            {catalog.previews[target]
              ? "빈 항목은 기관별 기본값으로 요청합니다."
              : "값을 지정한 항목만 요청에 포함됩니다."}
          </p>
          <Fields target={target} values={parameters} set={set} />
          {catalog.previews[target] && (
            <ProviderNote demo={catalog.demo} target={target} />
          )}
        </section>
        <div className="save-bar">
          {error && <div role="alert">{error}</div>}
          <div className="actions end">
            <a href={api ? "#api/" + api.id : "#library"} className="button">
              취소
            </a>
            <button className="primary" disabled={busy}>
              {busy ? "저장 중…" : "저장"}
            </button>
          </div>
        </div>
      </form>
    </>
  );
}

function Detail({ api, catalog }: { api: Api; catalog: Catalog }) {
  const [error, fail] = useState("");
  async function remove() {
    if (
      !confirm(
        "API 목록에서 삭제할까요? 기존 호출과 이름은 전체 이력에 남습니다.",
      )
    )
      return;
    try {
      await request("apis/" + api.id, "DELETE");
      location.hash = "library";
    } catch (e) {
      fail((e as Error).message);
    }
  }
  const base = catalog.targets[api.target || ""];
  return (
    <>
      <Title title={api.name} sub={api.description || "API #" + api.id}>
        <button onClick={remove}>삭제</button>
        <a className="button" href={"#edit/" + api.id}>
          수정
        </a>
        <a href={"#execute/" + api.id} className="button primary">
          실행 준비
        </a>
      </Title>
      {error && <div role="alert">{error}</div>}
      <section className="api-info">
        <h2>요청 설정</h2>
        <div className="url">
          <code className="method">{api.method}</code>
          <code>
            {base
              ? url(base, api.parameters, catalog.previews[api.target || ""])
              : "실행 대상 없음"}
          </code>
        </div>
        <dl>
          <dt>대상 별칭</dt>
          <dd>{api.target || "미설정"}</dd>
          <dt>문서 URL</dt>
          <dd>
            {api.documentationUrl ? (
              <a
                className="link"
                href={api.documentationUrl}
                target="_blank"
                rel="noreferrer"
              >
                {api.documentationUrl}
              </a>
            ) : (
              "미등록"
            )}
          </dd>
        </dl>
      </section>
      <History apiId={api.id} />
    </>
  );
}

function ProviderNote({ demo, target }: { demo: boolean; target: string }) {
  return (
    <div className={demo ? "note" : "warning"}>
      <b>
        {demo
          ? "기관 규격 실습 · 외부 전송 없음"
          : "실제 기관으로 전송 · 재시도 포함 최대 2회 차감"}
      </b>
      <div>
        {target === "kma"
          ? "격자 55, 127 · 직전 정시(KST)"
          : "예제 좌표 36.3, 127.3"}{" "}
        · 기본 1페이지, 10건, JSON
      </div>
      {demo && (
        <div>1~2 정상 · 3 업무 오류 · 4 인증 오류 · 5 재시도 · 6 대기</div>
      )}
    </div>
  );
}

export function Execution({
  api,
  catalog,
  inline = false,
  initial,
}: {
  api: Api;
  catalog: Catalog;
  inline?: boolean;
  initial?: Parameters;
}) {
  const [parameters, set] = useState(initial || api.parameters);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const base = catalog.targets[api.target || ""];
  const ready = base && api.method === "GET";
  async function execute(e: FormEvent) {
    e.preventDefault();
    wait(true);
    fail("");
    const route = location.hash;
    try {
      const result = await request<Run>(
        "apis/" + api.id + "/executions",
        "POST",
        parameters,
      );
      if (location.hash === route) location.hash = "result/" + result.id;
    } catch (e) {
      fail(
        e instanceof TypeError || e instanceof SyntaxError
          ? "실행 결과를 확인할 수 없습니다. 다시 보내기 전에 호출 이력을 확인하세요."
          : (e as Error).message,
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {!inline && (
        <Title title="API 실행" sub={api.name}>
          <a href={"#api/" + api.id} className="button">
            상세 설정
          </a>
        </Title>
      )}
      <form className="execution" onSubmit={execute}>
        <section className="stack">
          <h2>쿼리 파라미터</h2>
          {Object.values(api.parameters).some((v) => v != null) ? (
            <Fields
              execution
              target={api.target}
              values={parameters}
              set={set}
            />
          ) : (
            <p>정의된 파라미터가 없습니다. 설정에서 추가할 수 있습니다.</p>
          )}
          {api.target && catalog.previews[api.target] && (
            <ProviderNote demo={catalog.demo} target={api.target} />
          )}
          {api.target === "stations" && (
            <div className="note">
              pageNo를 1에서 2로 바꾸면 기상 관측 필드와 타입이 달라집니다.
            </div>
          )}
        </section>
        <section className="stack preview">
          <h2>요청 미리보기</h2>
          <div className="url">
            <code className="method">{api.method}</code>
            <code>
              {base
                ? url(base, parameters, catalog.previews[api.target || ""])
                : "미설정"}
            </code>
          </div>
          <h3>요청 헤더</h3>
          <dl>
            <dt>Accept</dt>
            <dd>
              <code>
                application/
                {catalog.previews[api.target || ""]
                  ? parameters.type || "json"
                  : "json"}
              </code>
            </dd>
          </dl>
          <p>
            이력에는 요청과 분석 결과만 저장합니다. 응답 원문은 보관하지
            않습니다.
          </p>
          {!ready && (
            <div role="alert">
              실행하려면{" "}
              <a className="link" href={"#edit/" + api.id}>
                설정에서 GET과 허용 대상
              </a>
              을 선택하세요.
            </div>
          )}
          {error && <div role="alert">{error}</div>}
          <div className="actions end">
            <button className="primary" disabled={busy || !ready}>
              {busy ? "응답 대기 중…" : "요청 전송"}
            </button>
          </div>
        </section>
      </form>
    </>
  );
}
export function ApiPage({
  page,
  id,
  catalog,
}: {
  page: string;
  id: string;
  catalog: Catalog;
}) {
  const { data, error } = useData<Api>("apis/" + id);
  if (!data) return <Wait error={error} />;
  const Page =
    page === "execute" ? Execution : page === "edit" ? Editor : Detail;
  return <Page api={data} catalog={catalog} />;
}
