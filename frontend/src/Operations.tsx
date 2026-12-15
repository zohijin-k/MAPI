import { useEffect, useState, type ReactNode } from "react";
import {
  type TreeNode,
  type Diff,
  request,
  useData,
  time,
  explain,
} from "./model";
import { Pager, Wait } from "./shared";
import { Tree } from "./Explorer";
import wordmark from "./wordmark.svg?no-inline";

type Route = {
  environment: string;
  origin: string;
  path: string;
  kind: string;
  automatic: boolean;
};
type Project = {
  name: string;
  category: string;
  description: string;
  project: string;
  environment: string;
  origin: string;
};
type Run = {
  id: number;
  endpoint: number;
  at: string;
  automatic: boolean;
  status: number | null;
  failure: string | null;
  ms: number;
  bytes: number;
  complete: boolean;
  attempts: number;
  firstStatus: number | null;
  previous: number | null;
  changed: boolean | null;
  scopeChanged: boolean;
};
type Detail = {
  run: Run;
  shape: { nodes: TreeNode[]; truncated: boolean } | null;
};
type Endpoint = {
  id: number;
  path: string;
  kind: string;
  verified: boolean;
  minutes: number;
  due: string | null;
  latest: Run | null;
};
type Entry = {
  id: number;
  project: Project;
  state: string;
  automatic: boolean;
  blocked: string | null;
  endpoints: Endpoint[];
};
type Data = { routes: Route[]; services: Entry[]; changes: Run[] };
type Action = (
  path: string,
  body: unknown,
  method?: string,
  next?: (id: number) => string,
) => void;
const kinds: Record<string, string> = {
  WEB: "웹 접근",
  JSON: "정적 JSON",
  HEALTH: "상태 API",
};
const errors: Record<string, string> = {
  ...explain,
  UNHEALTHY: "status가 UP, OK, HEALTHY 중 하나가 아닙니다.",
  INVALID_HTML: "비어 있거나 HTML 형식이 아닙니다.",
};
const short: Record<string, string> = {
  TIMEOUT: "시간 초과",
  NETWORK_ERROR: "연결 오류",
  BODY_TOO_LARGE: "64 KiB 초과",
  INVALID_JSON: "잘못된 JSON",
  INVALID_HTML: "HTML 미확인",
  UNHEALTHY: "상태 이상",
  HTTP_ERROR: "HTTP 오류",
};
const icons: Record<string, string> = {
  Overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  Services: "M3 4h18v6H3z M3 14h18v6H3z M6 7h1M6 17h1",
  History: "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2",
  Playground: "M4 5h16v14H4z M8 9l3 3-3 3M13 15h3",
  dark: "M20 14a8 8 0 0 1-10-10 8.5 8.5 0 1 0 10 10",
  light:
    "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  add: "M12 5v14M5 12h14",
  arrow: "M9 6l6 6-6 6",
  refresh: "M20 10a8 8 0 1 0-1 7 M20 4v6h-6",
};
function Icon({ name }: { name: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={icons[name]} />
    </svg>
  );
}
const links = ["overview", "services", "observations", "dashboard"];
function Rail({ section }: { section: number }) {
  const [dark, set] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  return (
    <aside className="rail">
      <a className="opsLogo" href="#overview">
        <img src={wordmark} alt="MAPI" />
      </a>
      <nav aria-label="주 메뉴">
        {["Overview", "Services", "History", "Playground"].map((name, i) => (
          <a
            key={name}
            href={"#" + links[i]}
            aria-current={section === i ? "page" : undefined}
          >
            <Icon name={name} />
            {name}
          </a>
        ))}
      </nav>
      <button
        aria-label={dark ? "라이트 모드" : "다크 모드"}
        onClick={() => {
          const t = dark ? "light" : "dark";
          localStorage.setItem("mapiTheme", t);
          document.documentElement.dataset.theme = t;
          set(!dark);
        }}
      >
        <Icon name={dark ? "light" : "dark"} />
        <span>{dark ? "라이트 모드" : "다크 모드"}</span>
      </button>
    </aside>
  );
}
document.documentElement.dataset.theme =
  localStorage.getItem("mapiTheme") || "light";
function Head({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="opHead">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="opActions">{children}</div>
    </header>
  );
}
function find(d: Data, r: Run) {
  const service = d.services.find((s) =>
    s.endpoints.some((e) => e.id === r.endpoint),
  )!;
  return {
    service,
    endpoint: service.endpoints.find((e) => e.id === r.endpoint)!,
  };
}
const stale = (e: Endpoint, s: Entry) =>
  !!e.latest &&
  Date.now() - Date.parse(e.latest.at) >
    (s.automatic && e.minutes ? 2 * e.minutes : 1440) * 60000;
function result(r: Run | null) {
  if (!r) return "미확인";
  if (r.failure) return r.failure === "BODY_TOO_LARGE" ? "주의" : "실패";
  return r.changed || r.scopeChanged || r.attempts > 1 ? "주의" : "정상";
}
function state(s: Entry, es = s.endpoints) {
  if (s.state !== "ACTIVE") return s.state === "ARCHIVED" ? "보관" : "일시중지";
  if (s.blocked && Date.parse(s.blocked) > Date.now()) return "대기";
  const states = es.map((e) => (stale(e, s) ? "주의" : result(e.latest)));
  if (!es.length || states.every((x) => x === "미확인")) return "미확인";
  if (states.every((x) => x === "실패")) return "실패";
  return states.every((x) => x === "정상") ? "정상" : "주의";
}
function Dot({ text }: { text: string }) {
  return (
    <span className="signal" data-state={text}>
      {text}
    </span>
  );
}
function outcome(r: Run) {
  return [
    r.status && "HTTP " + r.status,
    r.failure ? short[r.failure] || r.failure : r.ms + " ms",
    r.changed && "구조 변화",
    r.scopeChanged && "분석 범위 변화",
    r.attempts > 1 && "재시도",
  ]
    .filter(Boolean)
    .join(" · ");
}
function Empty({ children }: { children: ReactNode }) {
  return <div className="opEmpty">{children}</div>;
}
function Index({
  d,
  all,
  reload,
}: {
  d: Data;
  all: boolean;
  reload: () => void;
}) {
  const services = d.services.filter((s) => all || s.state !== "ARCHIVED");
  const [filter, set] = useState("");
  const groups = ["정상", "주의", "실패", "미확인", "대기", "일시중지", "보관"];
  return (
    <>
      <Head
        title={all ? "서비스 관리" : "서비스 현황"}
        sub={
          all
            ? "환경과 기본 주소별로 경로를 관리합니다."
            : "등록한 경로의 마지막 관측 기준 · 한국 시간"
        }
      >
        <button aria-label="목록 새로고침" onClick={reload}>
          <Icon name="refresh" />
        </button>
        <a href="#register" className="button primary">
          <Icon name="add" />
          서비스 등록
        </a>
      </Head>
      {services.length === 0 ? (
        <Empty>
          <h2>표시할 서비스가 없습니다</h2>
          <p>서비스를 등록한 뒤 첫 경로를 수동으로 확인하세요.</p>
        </Empty>
      ) : (
        <>
          <div className="counts">
            {["", ...groups].map((t) => {
              const count = services.filter((s) => !t || state(s) === t).length;
              return count || t === filter ? (
                <button
                  key={t}
                  aria-pressed={filter === t}
                  onClick={() => set(t)}
                >
                  {t ? <Dot text={t} /> : "전체"}
                  <b>{count}</b>
                </button>
              ) : null;
            })}
          </div>
          <div className={all ? "opList" : "cards"}>
            {services
              .filter((s) => !filter || filter === state(s))
              .map((s) => {
                const p = s.project,
                  es = s.endpoints,
                  latest = es
                    .flatMap((e) => (e.latest ? [e.latest] : []))
                    .sort((a, b) => b.id - a.id);
                const issue = latest.find(
                  (r) =>
                    r.failure || r.changed || r.scopeChanged || r.attempts > 1,
                );
                const last = latest[0],
                  st = state(s);
                return (
                  <a
                    key={s.id}
                    href={"#service/" + s.id}
                    className="serviceCard"
                  >
                    <div className="cardName">
                      <h2>{p.name}</h2>
                      <span>{p.environment}</span>
                      <Icon name="arrow" />
                    </div>
                    <div className="opLine">
                      <Dot text={st} />
                      <span>
                        {[...new Set(es.map((e) => kinds[e.kind]))].join(
                          " · ",
                        ) || "경로 없음"}
                      </span>
                    </div>
                    <div className="opNote">
                      {all
                        ? p.origin
                        : es.some((e) => stale(e, s))
                          ? "오래된 관측"
                          : issue
                            ? outcome(issue)
                            : last
                              ? outcome(last)
                              : "수동 확인 전"}
                    </div>
                    <div className="cardEnd">
                      <span>
                        {latest.length}/{es.length} 경로 확인
                      </span>
                      <time>{last ? time(last.at) : "—"}</time>
                    </div>
                  </a>
                );
              })}
          </div>
        </>
      )}
      {!all && d.changes.length > 0 && (
        <>
          <h2>최근 구조 변화</h2>
          <div className="opList">
            {d.changes.map((r) => {
              const { service, endpoint } = find(d, r);
              return (
                <a
                  className="changeLink"
                  key={r.id}
                  href={"#difference/" + r.previous + "/" + r.id}
                >
                  <b>
                    {service.project.name} · {service.project.environment}
                  </b>
                  <code>{endpoint.path}</code>
                  <span>{outcome(r)}</span>
                  {time(r.at)}
                </a>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
function Register({ d, act }: { d: Data; act: Action }) {
  const choices = d.routes.filter(
    (r, i) =>
      d.routes.findIndex(
        (o) => o.environment === r.environment && o.origin === r.origin,
      ) === i &&
      !d.services.some(
        (s) =>
          s.project.environment === r.environment &&
          s.project.origin === r.origin,
      ),
  );
  const [manual, setManual] = useState(!choices.length);
  return (
    <>
      <Head
        title="서비스 등록"
        sub="주소를 등록해도 승인된 경로를 추가하기 전에는 요청을 보내지 않습니다."
      />
      <form
        className="opForm"
        onSubmit={(event) => {
          event.preventDefault();
          const f = new FormData(event.currentTarget);
          const { origin, environment } = manual
            ? {
                origin: String(f.get("origin")).replace(/\/$/, ""),
                environment: String(f.get("environment")),
              }
            : choices[Number(f.get("route"))];
          f.delete("route");
          act(
            "services",
            { ...Object.fromEntries(f), origin, environment },
            "POST",
            (id) => "service/" + id,
          );
        }}
      >
        <label>
          서비스명
          <input required name="name" maxLength={60} />
        </label>
        <label>
          서비스 유형
          <input
            required
            name="category"
            maxLength={32}
            placeholder="백엔드, 정적 웹 등"
          />
        </label>
        {choices.length > 0 && (
          <label>
            환경 · 기본 주소
            <select
              name="route"
              onChange={(ev) => setManual(ev.target.value === "custom")}
            >
              {choices.map((r, i) => (
                <option key={i} value={i}>
                  {r.environment} · {r.origin}
                </option>
              ))}
              <option value="custom">직접 입력 · 호출 권한 없음</option>
            </select>
          </label>
        )}
        {manual && (
          <>
            <label>
              환경
              <select name="environment">
                <option>Production</option>
                <option>Preview</option>
                <option>Local</option>
                <option>Mock</option>
              </select>
            </label>
            <label>
              기본 주소
              <input
                type="url"
                required
                name="origin"
                placeholder="https://example.org"
                maxLength={260}
              />
            </label>
            <p>
              외부는 HTTPS 도메인, Local·Mock은 http://127.0.0.1과 포트만
              입력하세요. 경로와 키는 제외합니다.
            </p>
          </>
        )}
        <label>
          설명
          <input
            name="description"
            maxLength={240}
            placeholder="공개할 수 있는 설명만 입력하세요"
          />
        </label>
        <label>
          프로젝트 링크
          <input
            name="project"
            maxLength={200}
            placeholder="https://github.com/owner/repo"
          />
        </label>
        <div className="opActions">
          <a className="button" href="#services">
            취소
          </a>
          <button className="primary">등록</button>
        </div>
      </form>
    </>
  );
}
function Service({ d, s, act }: { d: Data; s: Entry; act: Action }) {
  const p = s.project,
    active = s.state === "ACTIVE";
  const routes = d.routes.filter(
    (r) => r.environment === p.environment && r.origin === p.origin,
  );
  const available = routes.filter(
    (r) => !s.endpoints.some((e) => r.path === e.path),
  );
  function settings(state: string, automatic = false) {
    act("services/" + s.id, { state, automatic }, "PUT");
  }
  return (
    <>
      <a className="opBack" href="#services">
        ‹ 서비스 관리
      </a>
      <Head
        title={p.name}
        sub={[p.environment, p.category, p.description]
          .filter(Boolean)
          .join(" · ")}
      >
        <a className="button" href={"#observations/" + s.id}>
          서비스 이력
        </a>
        <button onClick={() => settings(active ? "PAUSED" : "ACTIVE")}>
          {active ? "일시중지" : s.state === "ARCHIVED" ? "복원" : "관측 재개"}
        </button>
      </Head>
      <div className="opLine">
        <Dot text={state(s)} />
        <code>{p.origin}</code>
        {p.project && (
          <a className="link" href={p.project} target="_blank" rel="noreferrer">
            프로젝트 ↗
          </a>
        )}
      </div>
      {s.blocked && Date.parse(s.blocked) > Date.now() && (
        <p>호출 제한 · {time(s.blocked)} KST 이후 다시 시도하세요.</p>
      )}
      <div className="opSplit">
        <h2>엔드포인트 {s.endpoints.length}</h2>
        {available.length > 0 && (
          <form
            className="opActions"
            onSubmit={(ev) => {
              ev.preventDefault();
              const { path, kind } =
                available[Number(new FormData(ev.currentTarget).get("path"))];
              act("services/" + s.id + "/endpoints", { path, kind });
            }}
          >
            <select name="path" aria-label="허용 경로">
              {available.map((r, i) => (
                <option key={r.path} value={i}>
                  {kinds[r.kind]} · {r.path}
                </option>
              ))}
            </select>
            <button>경로 추가</button>
          </form>
        )}
      </div>
      <div className="opList">
        {!s.endpoints.length && (
          <Empty>
            {routes.length
              ? "등록한 경로가 없습니다."
              : "호출 권한이 없습니다. monitor.local에 허용 경로를 지정한 뒤 서버를 다시 시작하세요."}
          </Empty>
        )}
        {s.endpoints.map((e) => {
          const r = e.latest,
            policy = routes.find((v) => v.path === e.path && v.kind === e.kind);
          return (
            <article className="opEndpoint" key={e.id}>
              <div>
                <div className="opLine">
                  <b>{kinds[e.kind]}</b>
                  <code>GET {e.path}</code>
                  <Dot text={state(s, [e])} />
                </div>
                <p>
                  {r ? time(r.at) + " · " + outcome(r) : "관측 기록 없음"}
                  {stale(e, s) && " · 오래된 관측"}
                </p>
                {r?.failure && <p className="opError">{errors[r.failure]}</p>}
              </div>
              <div className="opActions">
                {r && (
                  <a className="button" href={"#observation/" + r.id}>
                    응답 분석
                  </a>
                )}
                <a
                  className="button"
                  href={"#observations/" + s.id + "/" + e.id}
                >
                  이력
                </a>
                <button
                  className="primary"
                  disabled={
                    !active ||
                    !policy ||
                    !!(s.blocked && Date.parse(s.blocked) > Date.now())
                  }
                  onClick={() => act("endpoints/" + e.id + "/check", {})}
                >
                  수동 확인
                </button>
              </div>
              <div className="opLine">
                {policy?.automatic && e.verified ? (
                  <>
                    <label>
                      자동 주기{" "}
                      <select
                        value={e.minutes}
                        onChange={(ev) =>
                          act(
                            "endpoints/" + e.id,
                            { minutes: Number(ev.target.value) },
                            "PUT",
                          )
                        }
                      >
                        {[
                          ...new Set([
                            0,
                            5,
                            15,
                            30,
                            60,
                            120,
                            360,
                            720,
                            1440,
                            e.minutes,
                          ]),
                        ].map((n) => (
                          <option value={n} key={n}>
                            {n ? n + "분" : "끔"}
                          </option>
                        ))}
                      </select>
                    </label>
                    {s.automatic && e.minutes > 0 && e.due && (
                      <span>다음 확인 {time(e.due)}</span>
                    )}
                  </>
                ) : (
                  <span>
                    {!policy
                      ? "허용 해제됨"
                      : policy.automatic
                        ? "수동 성공 후 주기 설정 가능"
                        : "수동 확인만 허용"}
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <div className="opSplit">
        <div>
          <h2>자동 관측 · {s.automatic ? "켬" : "끔"}</h2>
          <p>허용된 경로에 주기를 지정한 뒤 시작하세요.</p>
        </div>
        <button
          disabled={
            !active || (!s.automatic && !s.endpoints.some((e) => e.minutes > 0))
          }
          onClick={() => settings("ACTIVE", !s.automatic)}
        >
          자동 관측 {s.automatic ? "끄기" : "켜기"}
        </button>
      </div>
      {s.state !== "ARCHIVED" && (
        <div className="opSplit">
          <p>보관하면 이력은 남고 모든 관측이 중단됩니다.</p>
          <button onClick={() => settings("ARCHIVED")}>서비스 보관</button>
        </div>
      )}
    </>
  );
}
function History({
  d,
  service,
  endpoint,
}: {
  d: Data;
  service: string;
  endpoint: string;
}) {
  const [query, set] = useState({
    service,
    endpoint,
    result: "all",
    start: "",
    end: "",
    ascending: "false",
  });
  const [page, move] = useState(0),
    [picked, pick] = useState<Run[]>([]);
  function change(k: string, v: string) {
    set({ ...query, [k]: v, ...(k === "service" ? { endpoint: "" } : {}) });
    pick([]);
    move(0);
  }
  const params = new URLSearchParams({
    result: query.result,
    ascending: query.ascending,
    page: String(page),
  });
  if (query.service) params.set("service", query.service);
  if (query.endpoint) params.set("endpoint", query.endpoint);
  if (query.start) params.set("from", query.start + "T00:00:00+09:00");
  if (query.end)
    params.set(
      "until",
      new Date(
        Date.parse(query.end + "T00:00:00+09:00") + 86400000,
      ).toISOString(),
    );
  const { data, error } = useData<Run[]>("monitor/history?" + params);
  const es = d.services
    .filter((s) => !query.service || s.id === Number(query.service))
    .flatMap((s) =>
      s.endpoints.map((e) => [e.id, s.project.name + " · " + e.path] as const),
    );
  const ids = picked.map((r) => r.id).sort((a, b) => a - b);
  return (
    <>
      <Head
        title="관측 이력"
        sub="같은 경로에서 두 실행을 선택하세요. 날짜는 한국 시간 기준입니다."
      >
        {ids.length === 2 ? (
          <a className="button primary" href={"#difference/" + ids.join("/")}>
            두 실행 비교
          </a>
        ) : (
          <button disabled>비교 {ids.length}/2</button>
        )}
      </Head>
      <div className="opFilters">
        <label>
          서비스
          <select
            value={query.service}
            onChange={(e) => change("service", e.target.value)}
          >
            <option value="">전체</option>
            {d.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.project.name} · {s.project.environment}
              </option>
            ))}
          </select>
        </label>
        <label>
          엔드포인트
          <select
            value={query.endpoint}
            onChange={(e) => change("endpoint", e.target.value)}
          >
            <option value="">전체</option>
            {es.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          결과
          <select
            value={query.result}
            onChange={(e) => change("result", e.target.value)}
          >
            <option value="all">전체</option>
            <option value="success">성공</option>
            <option value="failure">실패·불완전</option>
            <option value="change">구조·범위 변화</option>
          </select>
        </label>
        <label>
          시작일
          <input
            type="date"
            value={query.start}
            max={query.end}
            onChange={(e) => change("start", e.target.value)}
          />
        </label>
        <label>
          종료일
          <input
            type="date"
            value={query.end}
            min={query.start}
            onChange={(e) => change("end", e.target.value)}
          />
        </label>
        <label>
          정렬
          <select
            value={query.ascending}
            onChange={(e) => change("ascending", e.target.value)}
          >
            <option value="false">최신순</option>
            <option value="true">과거순</option>
          </select>
        </label>
      </div>
      {!data ? (
        <Wait error={error} />
      ) : !data.length ? (
        <Empty>조건에 맞는 관측이 없습니다.</Empty>
      ) : (
        <>
          <div className="opList">
            {data.slice(0, 30).map((r) => {
              const { service: s, endpoint: e } = find(d, r),
                checked = ids.includes(r.id);
              return (
                <div className="runRow" key={r.id}>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={"실행 " + r.id + " 선택"}
                      checked={checked}
                      disabled={
                        !checked &&
                        (picked.length === 2 ||
                          (!!picked.length &&
                            picked[0].endpoint !== r.endpoint))
                      }
                      onChange={() =>
                        pick(
                          checked
                            ? picked.filter((x) => x.id !== r.id)
                            : [...picked, r],
                        )
                      }
                    />
                  </label>
                  <a href={"#observation/" + r.id}>
                    <div>
                      <b>{s.project.name}</b> · {s.project.environment}
                      <p>
                        <code>{e.path}</code>
                      </p>
                    </div>
                    <Dot text={result(r)} />
                    <div>
                      {outcome(r)}
                      <p>
                        {kinds[e.kind]} · {r.automatic ? "자동" : "수동"}
                      </p>
                    </div>
                    <time>{time(r.at)}</time>
                    <Icon name="arrow" />
                  </a>
                </div>
              );
            })}
          </div>
          <Pager page={page} more={data.length > 30} set={move} />
        </>
      )}
    </>
  );
}
function Facts({ r }: { r: Run }) {
  return (
    <div className="facts">
      <div className="opLine">
        <Dot text={result(r)} />
        <b>{r.status ? "HTTP " + r.status : "응답 없음"}</b>
        {r.ms} ms · {r.bytes.toLocaleString()} B{!r.complete && " (불완전)"}
      </div>
      <p>
        {time(r.at)} KST · {r.automatic ? "자동" : "수동"} · {r.attempts}회 시도{" "}
        {r.attempts === 2 && "(첫 응답 " + r.firstStatus + ")"}
      </p>
      {r.failure && (
        <p className="opError">
          {r.failure} · {errors[r.failure]}
        </p>
      )}
    </div>
  );
}
function Explorer({ d, id, other }: { d: Data; id: string; other: string }) {
  const { data, error } = useData<
    Detail | { before: Detail; after: Detail; diff: Diff }
  >("monitor/history/" + id + (other ? "/compare?with=" + other : ""));
  if (!data) return <Wait error={error} />;
  const a = "before" in data ? data.before : data,
    r = a.run,
    { endpoint: e, service: s } = find(d, r);
  return (
    <>
      <a className="opBack" href={"#observations/" + s.id + "/" + e.id}>
        ‹ 경로 이력
      </a>
      <Head
        title={other ? "두 실행 비교" : "응답 분석"}
        sub={
          s.project.name + " · " + s.project.environment + " · " + kinds[e.kind]
        }
      />
      <code>
        GET {s.project.origin}
        {e.path}
      </code>
      {"diff" in data ? (
        <>
          <div className="opPair">
            {[a, data.after].map((x) => (
              <a key={x.run.id} href={"#observation/" + x.run.id}>
                <Facts r={x.run} />
                <p>
                  {x.shape
                    ? x.shape.truncated
                      ? "부분 분석"
                      : "전체 분석"
                    : "구조 미확인"}
                </p>
              </a>
            ))}
          </div>
          <h2>구조 차이</h2>
          {data.diff.coverage === "UNAVAILABLE" ? (
            <Empty>
              구조 미확인 · 분석 가능한 동일 경로의 성공끼리 또는 오류끼리
              비교하세요.
            </Empty>
          ) : (
            <>
              {data.diff.coverage === "PARTIAL" && (
                <p>부분 분석 · 확인 가능한 경로만 비교합니다.</p>
              )}
              <div className="opList">
                {data.diff.changes.length === 0 ? (
                  <Empty>분석 범위 내에서 관찰한 변화가 없습니다.</Empty>
                ) : (
                  data.diff.changes.map((c) => (
                    <div className="changeLink" key={c.path}>
                      <code>{c.path}</code>
                      <b>
                        {c.kind === "TYPE"
                          ? "타입 변경"
                          : c.kind === "ADDED"
                            ? "추가 관찰"
                            : "미관찰"}
                      </b>
                      <span>
                        {c.before.join(", ") || "—"} →{" "}
                        {c.after.join(", ") || "—"}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <Facts r={r} />
          <div className="opSplit">
            <h2>응답 구조</h2>
            {r.previous && (
              <a
                className="button"
                href={"#difference/" + r.previous + "/" + r.id}
              >
                이전 {r.failure ? "오류" : "성공"} 응답과 비교
              </a>
            )}
          </div>
          {a.shape ? (
            <>
              {a.shape.truncated && (
                <p>
                  부분 분석 · 허용 목록 또는 분석 한도 밖의 필드가 있습니다.
                </p>
              )}
              <div className="opTree">
                <Tree nodes={a.shape.nodes} />
              </div>
            </>
          ) : (
            <Empty>
              {e.kind === "WEB"
                ? "웹 접근만 확인합니다. HTML은 보관하지 않습니다."
                : "구조를 확인할 수 없습니다."}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
export function Operations({ route }: { route: string }) {
  const [page, id = "", other = ""] = route.split("/");
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [d, update] = useState<Data>();
  const section =
    page === "overview"
      ? 0
      : ["services", "register", "service"].includes(page)
        ? 1
        : 2;
  async function load() {
    const data = await request<Data>("monitor");
    update(data);
  }
  useEffect(() => {
    load().catch((e) => fail(e.message));
    const interval = setInterval(() => {
      if (!document.hidden && page !== "register")
        load().catch((e) => fail(e.message));
    }, 30000);
    return () => clearInterval(interval);
  }, [page]);
  const act: Action = async (path, body, method = "POST", next) => {
    if (busy) return;
    lock(true);
    fail("");
    try {
      const id = await request<number>("monitor/" + path, method, body);
      if (next) location.hash = next(id);
      else await load();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  };
  const service = d?.services.find((s) => s.id === Number(id));
  return (
    <div className="ops">
      <Rail section={section} />
      <main className="opsMain" aria-busy={busy}>
        {error && <div role="alert">{error}</div>}
        {!d ? (
          !error && <Wait />
        ) : page === "overview" || page === "services" ? (
          <Index
            d={d}
            all={page === "services"}
            reload={() => load().catch((e) => fail(e.message))}
          />
        ) : page === "register" ? (
          <Register d={d} act={act} />
        ) : page === "service" ? (
          service ? (
            <Service d={d} s={service} act={act} />
          ) : (
            <Empty>서비스가 없습니다.</Empty>
          )
        ) : page === "observations" ? (
          <History d={d} service={id} endpoint={other} />
        ) : (
          <Explorer d={d} id={id} other={other} />
        )}
        {busy && (
          <div role="status" className="busyNote">
            처리 중…
          </div>
        )}
      </main>
    </div>
  );
}
