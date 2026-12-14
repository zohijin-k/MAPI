import { useState, type FormEvent } from "react";
import { ChevronRight, Pencil, Play, Trash2, LoaderCircle } from "lucide-react";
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
import { Add, Empty, Pager, Title, Wait } from "./shared";
import { History } from "./History";

export function Library({ catalog }: { catalog: Catalog }) {
  const [page, set] = useState(0);
  const { data, error } = useData<Api[]>(`apis?page=${page}&size=10`);
  return (
    <>
      <Title
        title="API 라이브러리"
        sub="API의 설정을 관리하고 요청을 실행하세요."
      >
        <Add />
      </Title>
      <section>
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
                          <p>{a.description}</p>
                        </td>
                        <td>
                          <code className="method">{a.method}</code>
                        </td>
                        <td>
                          <code>
                            {catalog.targets[a.target || ""] || "미설정"}
                          </code>
                        </td>
                        <td>
                          <div className="actions">
                            <a href={"#edit/" + a.id} className="button">
                              수정
                            </a>
                            <a href={"#execute/" + a.id} className="button">
                              <Play />
                              실행
                            </a>
                          </div>
                        </td>
                        <td>
                          <a
                            aria-label={a.name + " 상세"}
                            href={"#api/" + a.id}
                          >
                            <ChevronRight />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={page} more={data.length === 10} set={set} />
          </>
        )}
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
            {key} · {i ? "페이지당 건수" : "페이지 번호"}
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
          {target === "kma" ? "dataType" : "_type"} · 응답 형식
          <select
            value={values.type || ""}
            onChange={(e) => set({ ...values, type: e.target.value || null })}
          >
            {!execution && <option value="">사용 안 함</option>}
            <option value="json">json</option>
            <option value="xml">xml</option>
          </select>
        </label>
      )}
    </div>
  );
}
const defaults: Parameters = { pageNo: null, numOfRows: null, type: null };
export function Editor({ api, catalog }: { api?: Api; catalog: Catalog }) {
  const [parameters, set] = useState(api?.parameters || defaults);
  const [target, choose] = useState(api?.target || "");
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
        sub="키와 개인정보는 입력하지 마세요. 이름과 설정은 데이터베이스에 저장됩니다."
      />
      <form onSubmit={save} autoComplete="off">
        <section className="pad stack">
          <h2>기본 정보</h2>
          <div className="fields">
            <label>
              서비스명
              <input
                name="name"
                required
                maxLength={100}
                defaultValue={api?.name}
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
              placeholder="API 용도와 응답 내용을 적어 주세요."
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
              {Object.keys(catalog.targets)
                .sort()
                .map((k) => (
                  <option key={k} value={k}>
                    {labels[k] || k} · {k}
                  </option>
                ))}
            </select>
          </label>
          <p>
            {catalog.targets[target] ||
              "서버가 허용한 대상의 GET만 실행할 수 있습니다."}
          </p>
          <hr />
          <h2>쿼리 파라미터</h2>
          <p>
            기본값을 지정한 항목만 요청에 포함됩니다. 서버가 요청 형식을
            지원하는지 확인하세요.
          </p>
          <Fields target={target} values={parameters} set={set} />
          {catalog.previews[target] && (
            <ProviderNote demo={catalog.demo} target={target} />
          )}
          {error && <div role="alert">{error}</div>}
          <div className="actions end">
            <a href={api ? "#api/" + api.id : "#library"} className="button">
              취소
            </a>
            <button className="primary" disabled={busy}>
              {busy ? "저장 중…" : "저장"}
            </button>
          </div>
        </section>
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
        <button onClick={remove}>
          <Trash2 />
          삭제
        </button>
        <a className="button" href={"#edit/" + api.id}>
          <Pencil />
          수정
        </a>
        <a href={"#execute/" + api.id} className="button primary">
          <Play />
          실행 준비
        </a>
      </Title>
      {error && <div role="alert">{error}</div>}
      <section className="pad stack">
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
          ? "격자 55, 127과 실행 시점의 직전 정시(KST)를 사용합니다."
          : "예제 위치는 위도 36.3, 경도 127.3으로 고정됩니다."}{" "}
        비운 항목은 1페이지, 10건, JSON으로 요청합니다.
      </div>
      {demo && (
        <div>
          페이지당 2건으로 설정하고 pageNo를 바꿔 보세요. 1~2는 정상, 3은 업무
          오류, 4는 인증 오류, 5는 503 재시도, 6은 429 대기입니다.
        </div>
      )}
    </div>
  );
}

function Execution({ api, catalog }: { api: Api; catalog: Catalog }) {
  const [parameters, set] = useState(api.parameters);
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
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Title title="API 실행" sub={api.name}>
        <a href={"#api/" + api.id} className="button">
          상세 설정
        </a>
      </Title>
      <form onSubmit={execute}>
        <section className="pad stack">
          <h2>요청 미리보기</h2>
          <div className="url">
            <code className="method">{api.method}</code>
            <code>
              {base
                ? url(base, parameters, catalog.previews[api.target || ""])
                : "미설정"}
            </code>
          </div>
          <h3>쿼리 파라미터</h3>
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
              학습용 기상 관측 데이터는 pageNo가 2일 때 필드와 타입이
              달라집니다.
            </div>
          )}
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
          <hr />
          <p>
            실행하면 요청 정보, 상태, 수신 크기, 시간과 구조가 저장됩니다. 응답
            원문은 보관하지 않습니다.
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
              {busy ? (
                <>
                  <LoaderCircle className="spin" />
                  응답 대기 중…
                </>
              ) : (
                <>
                  <Play />
                  요청 전송
                </>
              )}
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
