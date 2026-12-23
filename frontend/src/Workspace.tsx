import { Selection } from "./Selection";
import { useViewState } from "./navigation";
import { useState, useEffect } from "react";
import {
  type Api,
  type Catalog,
  type Run,
  useData,
  request,
  url,
} from "./model";
import {
  Library,
  Editor,
  Endpoint,
  QueryFields,
  defaults,
  type Config,
  blank,
} from "./Library";
import { History, Comparison } from "./History";
import { PageHeader, Wait, Add } from "./shared";
import { Response, type Submitted } from "./Response";

const tabs = { test: "테스트", library: "등록 API", history: "테스트 기록" };

function useApis() {
  const [rows, set] = useState<Api[]>(),
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    async function all() {
      const apis: Api[] = [];
      for (let page = 0; active; page++) {
        const data = await request<Api[]>("apis?size=100&page=" + page);
        apis.push(...data);
        if (data.length < 100) break;
      }
      if (active) set(apis);
    }
    all().catch((err) => {
      if (active) fail(err.message);
    });
    return () => {
      active = false;
    };
  }, []);
  return { rows, set, error };
}
function initial(api?: Api, run?: Run): Config {
  const parameters = { ...(api?.parameters ?? blank) };
  if (api && run && run.observation.target === api.target) {
    const query = new URLSearchParams(
      run.observation.requestUrl?.split("?")[1],
    );
    if (parameters.pageNo && query.has("pageNo"))
      parameters.pageNo = Number(query.get("pageNo"));
    if (parameters.numOfRows && query.has("numOfRows"))
      parameters.numOfRows = Number(query.get("numOfRows"));
    const format = query.get("_type") || query.get("dataType");
    if (parameters.type && format) parameters.type = format.toLowerCase();
  }
  return { target: api?.target || "", parameters };
}
function Test({
  apis,
  api,
  catalog,
  prior,
  update,
}: {
  apis: Api[];
  api?: Api;
  catalog: Catalog;
  prior?: Run;
  update: (api: Api) => void;
}) {
  const [config, set] = useViewState(
    "request:" + JSON.stringify([api?.id, prior?.id, initial(api, prior)]),
    () => initial(api, prior),
  );
  const [result, show] = useState<Submitted>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [editing, edit] = useState(false);
  const { target, parameters } = config;
  const address = catalog.targets[target];
  const actual = address
    ? url(address, parameters, catalog.previews[target])
    : "";
  const changed = api?.target !== target;
  const allowed = !!address && api?.method === "GET" && !changed;
  function change(next: Config) {
    set(next);
    fail("");
    show(undefined);
  }
  return (
    <div className="workspacePanel">
      <form
        className="requestArea"
        onSubmit={async (ev) => {
          ev.preventDefault();
          if (busy) return;
          if (!allowed || !api) {
            edit(true);
            return;
          }
          wait(true);
          fail("");
          show(undefined);
          try {
            show(
              await request<Submitted>(
                "apis/" + api.id + "/executions?preview=true",
                "POST",
                parameters,
              ),
            );
          } catch (err) {
            fail((err as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <header>
          <h2>요청</h2>
          <div className="opActions">
            <select
              aria-label="등록 API 불러오기"
              disabled={busy}
              value={api?.id || ""}
              onChange={(ev) => {
                if (ev.target.value === "new") {
                  edit(true);
                  return;
                }
                location.hash = ev.target.value
                  ? "execute/" + ev.target.value
                  : "test";
              }}
            >
              <option value="">등록 API 불러오기</option>
              {apis.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.name}
                </option>
              ))}
              <option value="new">＋ API 등록</option>
            </select>
            <button type="button" disabled={busy} onClick={() => edit(true)}>
              설정 저장
            </button>
          </div>
        </header>
        <div className="requestLine">
          <Endpoint
            value={target}
            catalog={catalog}
            locked={busy}
            onChange={(k) => change(defaults(catalog, k))}
          />
          <button
            className="primary"
            disabled={!address || busy || (!!api && api.method !== "GET")}
          >
            {busy
              ? "전송 중…"
              : address && !allowed
                ? api
                  ? "변경 저장"
                  : "API 등록"
                : "요청 전송"}
          </button>
        </div>
        {api && api.method !== "GET" && <p>GET 방식만 실행할 수 있습니다.</p>}
        {api && changed && <p>엔드포인트 변경은 설정 저장 후 적용됩니다.</p>}
        <QueryFields
          disabled={busy}
          config={config}
          catalog={catalog}
          change={(parameters) => change({ target, parameters })}
        />
        {actual.includes("?") && (
          <code className="requestPreview">{actual}</code>
        )}
        {error && <div role="alert">{error}</div>}
      </form>
      <Response
        key={result?.run.id || 0}
        result={result}
        busy={busy}
        hint={
          !Object.keys(catalog.targets).length
            ? "허용된 엔드포인트가 없어요"
            : !address
              ? "등록 API를 불러오거나 엔드포인트를 선택하세요"
              : api && api.method !== "GET"
                ? "GET 방식의 API를 선택하세요"
                : !allowed
                  ? api
                    ? "변경 사항을 먼저 저장하세요"
                    : "선택한 API를 먼저 등록하세요"
                  : undefined
        }
      />
      {editing && (
        <Editor
          api={api}
          initial={config}
          catalog={catalog}
          close={() => edit(false)}
          saved={(saved) => {
            edit(false);
            update(saved);
            change(initial(saved));
            location.hash = "execute/" + saved.id;
          }}
        />
      )}
    </div>
  );
}

export function Workspace({ route }: { route: string }) {
  const [page, id, other] = route.split("/");
  const active = ["library", "new", "edit"].includes(page)
    ? "library"
    : ["result", "compare", "history"].includes(page)
      ? "history"
      : "test";
  const { data: catalog, error } = useData<Catalog>("catalog");
  const { rows, set, error: listError } = useApis();
  const previous = useData<Run>("executions/" + id, page === "repeat");
  const api = rows?.find(
    (a) => a.id === (page === "repeat" ? previous.data?.apiId : Number(id)),
  );
  const loading = !catalog || !rows || (page === "repeat" && !previous.data);
  return (
    <div className="ops">
      <main className={"pageFrame opsMain apiPage page-" + page}>
        <PageHeader
          title="API 테스트"
          navigation={
            <nav className="statusTabs" aria-label="API 테스트">
              {Object.entries(tabs).map(([key, title]) => (
                <a
                  key={key}
                  href={"#" + key}
                  aria-current={active === key ? "page" : undefined}
                >
                  {title}
                </a>
              ))}
              <Selection />
            </nav>
          }
        >
          {active === "library" ? (
            <Add />
          ) : active === "test" ? (
            <span className="localOnly">로컬 전용</span>
          ) : null}
        </PageHeader>
        {loading ? (
          <Wait error={error || listError || previous.error} />
        ) : ["api", "edit", "execute", "repeat"].includes(page) && !api ? (
          <div className="empty">
            사용 가능한 API가 없습니다.{" "}
            <a className="link" href="#library">
              등록 API 보기
            </a>
          </div>
        ) : active === "test" ? (
          <Test
            api={api}
            apis={rows}
            catalog={catalog}
            prior={previous.data}
            update={(saved) =>
              set([saved, ...rows.filter((a) => a.id !== saved.id)])
            }
          />
        ) : active === "library" ? (
          <>
            <Library
              catalog={catalog}
              apis={rows}
              removed={(a) => set(rows.filter((row) => row.id !== a.id))}
            />
            {page !== "library" && (
              <Editor
                api={api}
                catalog={catalog}
                close={() => (location.hash = "library")}
                saved={() => (location.hash = "library")}
              />
            )}
          </>
        ) : page === "compare" ? (
          <Comparison id={id} other={other} />
        ) : (
          <History apis={rows} initialId={id} />
        )}
      </main>
    </div>
  );
}
