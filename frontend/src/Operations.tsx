import { switchView } from "./transition";
import { Dialog, Icon, RecordRow, RecordDrawer, RecordPager } from "./Records";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  type TreeNode,
  type Diff,
  request,
  useData,
  time,
  explain,
} from "./model";
import { PageHeader, useCapacity, Wait } from "./shared";
import { Tree } from "./Explorer";
import { categories, Overview } from "./Overview";
import mark from "./mark.svg?no-inline";
import wordmark from "./wordmark.svg?no-inline";

type Route = {
  timeoutMs: number;
  dailyLimit: number;
  environment: string;
  origin: string;
  path: string;
  kind: string;
  automatic: boolean;
};
type Project = {
  projectId: number;
  name: string;
  category: string;
  description: string;
  project: string;
  environment: string;
  origin: string;
};
type Run = {
  nextDue: string | null;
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
export type Endpoint = {
  observationType: string;
  used: number;
  lastFailure: string | null;
  failedAt: string | null;
  failureSince: string | null;
  awaitingAutomatic?: boolean;
  id: number;
  path: string;
  kind: string;
  verified: boolean;
  minutes: number;
  due: string | null;
  latest: Run | null;
};
export type Entry = {
  id: number;
  project: Project;
  state: string;
  automatic: boolean;
  blocked: string | null;
  endpoints: Endpoint[];
};
type Data = {
  originLimit?: number;
  paused: boolean;
  routes: Route[];
  services: Entry[];
  changes: Run[];
};
type Action = (
  path: string,
  body: unknown,
  method?: string,
  next?: (id: number) => string,
) => Promise<boolean>;
const kinds: Record<string, string> = {
  WEB: "배포 접근 상태",
  JSON: "공개 데이터",
  HEALTH: "상태 API",
  API_JSON: "JSON API",
};
const errors: Record<string, string> = {
  ...explain,
  NETWORK_ERROR:
    "연결 실패 · 배포 상태와 허용한 호스트의 고정 IPv4를 확인하세요.",
  HTTP_ERROR:
    "HTTP 오류 · 응답 코드와 배포 경로를 확인한 뒤 수동으로 다시 관측하세요.",
  TIMEOUT: "시간 초과 · 서비스 응답 시간과 경로별 제한 시간을 확인하세요.",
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
const links = [
  {
    route: "overview",
    label: "모니터",
    compact: "모니터",
  },
  {
    route: "services",
    label: "프로젝트 관리",
    compact: "관리",
  },
  {
    route: "test",
    label: "API 테스트",
    compact: "API",
  },
];
export function Rail({ page }: { page: string }) {
  const section = [
    "overview",
    "observations",
    "observation",
    "difference",
  ].includes(page)
    ? "overview"
    : ["services", "register", "service"].includes(page)
      ? "services"
      : "test";
  const [dark, set] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  const menu = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = menu.current;
    const active = nav?.querySelector("a[aria-current]");
    if (!nav || !active) return;

    const align = (animate: boolean) => {
      const item = active.getBoundingClientRect();
      const x = item.left - nav.getBoundingClientRect().left - nav.clientLeft;
      const style = nav.style;
      if (
        style.getPropertyValue("--lens-x") === x + "px" &&
        style.getPropertyValue("--lens-width") === item.width + "px"
      )
        return;
      style.setProperty("--slide-time", animate ? "300ms" : "0ms");
      style.setProperty("--lens-x", x + "px");
      style.setProperty("--lens-width", item.width + "px");
    };

    align(nav.style.getPropertyValue("--lens-x") !== "");
    const observer = new ResizeObserver(() => align(false));
    observer.observe(nav);
    observer.observe(active);
    return () => observer.disconnect();
  }, [section]);
  return (
    <header className="rail">
      <a className="opsLogo" href="#overview">
        <picture>
          <source media="(max-width: 1100px)" srcSet={mark} />
          <img src={wordmark} alt="MAPI" />
        </picture>
      </a>
      <nav ref={menu} aria-label="주 메뉴">
        {links.map(({ route, label, compact }) => (
          <a
            key={route}
            aria-label={label}
            title={label}
            href={"#" + route}
            aria-current={section === route ? "page" : undefined}
          >
            <span className="fullLabel">{label}</span>
            <span className="compactLabel">{compact}</span>
          </a>
        ))}
      </nav>
      <button
        aria-label={dark ? "라이트 모드" : "다크 모드"}
        onClick={() => {
          const t = dark ? "light" : "dark";
          localStorage.setItem("mapiTheme", t);
          switchView(() => {
            document.documentElement.dataset.theme = t;
            set(!dark);
          });
        }}
      >
        <Icon name={dark ? "light" : "dark"} />
      </button>
    </header>
  );
}
function StatusTabs({ history = false }: { history?: boolean }) {
  return (
    <nav className="statusTabs" aria-label="모니터 보기">
      <a href="#overview" aria-current={!history ? "page" : undefined}>
        현재 상태
      </a>
      <a href="#observations" aria-current={history ? "page" : undefined}>
        관측 기록
      </a>
    </nav>
  );
}
document.documentElement.dataset.theme =
  localStorage.getItem("mapiTheme") || "light";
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
function state(s: Entry, e?: Endpoint) {
  if (s.state !== "ACTIVE") return s.state === "ARCHIVED" ? "보관" : "일시중지";
  if (!e) return "미확인";
  if (e.latest?.failure) return result(e.latest);
  return e.awaitingAutomatic || stale(e, s) ? "주의" : result(e.latest);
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
    r.failure && (short[r.failure] || r.failure),
    r.ms + " ms",
    !r.complete && !r.failure && "부분 수신",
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
function projects(services: Entry[]) {
  const groups = new Map<number, Entry[]>();
  for (const s of services) {
    const id = s.project.projectId;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(s);
  }
  return [...groups.values()];
}
function targets(entries: Entry[]) {
  const order = ["WEB", "JSON", "HEALTH", "API_JSON"];
  return entries
    .flatMap((s) => s.endpoints.map((e) => ({ s, e })))
    .sort((a, b) => order.indexOf(a.e.kind) - order.indexOf(b.e.kind));
}
function policyFor(d: Data, s: Entry, e: Endpoint) {
  return d.routes.find(
    (r) =>
      r.origin === s.project.origin &&
      r.environment === s.project.environment &&
      r.path === e.path &&
      r.kind === e.kind,
  );
}
function Schedule({
  entries,
  paused,
}: {
  entries: ReturnType<typeof targets>;
  paused: boolean;
}) {
  return (
    <section id="schedule" popover="auto" aria-label="자동 관측 일정">
      <header>
        <h2>자동 관측 경로 {entries.length}개</h2>
        <small>한국 시간</small>
        <button
          popoverTarget="schedule"
          popoverTargetAction="hide"
          aria-label="닫기"
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="scheduleColumns" aria-hidden="true">
        <span>프로젝트</span>
        <span>관측 대상</span>
        <span>주기</span>
        <span>다음 확인</span>
      </div>
      <div className="scheduleList">
        {entries.map(({ s, e }) => {
          const waiting = s.blocked && Date.parse(s.blocked) > Date.now();
          const address = s.project.origin + e.path;
          return (
            <a key={e.id} href={"#service/" + s.id} title={address}>
              <span>
                <strong>{s.project.name}</strong>
                <small>{s.project.environment}</small>
              </span>
              <span>
                {e.kind === "WEB" ? "웹 접근" : kinds[e.kind]}
                <code>{e.path}</code>
              </span>
              <span>
                {e.minutes % 60 ? e.minutes + "분" : e.minutes / 60 + "시간"}
              </span>
              <span>
                {paused ? (
                  "일시중지"
                ) : waiting ? (
                  "호출 대기"
                ) : e.due ? (
                  <time dateTime={e.due}>{time(e.due).slice(0, 11)}</time>
                ) : (
                  "예약 대기"
                )}
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}
function Index({
  d,
  all,
  loadAlert,
  reload,
  act,
}: {
  d: Data;
  all: boolean;
  loadAlert: ReactNode;
  reload: () => void;
  act: Action;
}) {
  const list = projects(
    d.services.filter((s) => all || s.state !== "ARCHIVED"),
  );
  const enabled = targets(d.services).filter(
    ({ s, e }) =>
      s.state === "ACTIVE" &&
      s.automatic &&
      e.minutes &&
      policyFor(d, s, e)?.automatic,
  );
  const checks = targets(list.flat());
  const control = (
    <>
      {enabled.length ? (
        <button
          className="scheduleToggle"
          data-paused={d.paused}
          popoverTarget="schedule"
        >
          자동 관측 {enabled.length}개{d.paused && " 중지됨"}{" "}
          <Icon name="down" />
        </button>
      ) : (
        <span>자동 관측 0개</span>
      )}
      {(enabled.length > 0 || d.paused) && (
        <button onClick={() => act("automation", { paused: !d.paused }, "PUT")}>
          {d.paused ? "전체 재개" : "전체 일시중지"}
        </button>
      )}
    </>
  );
  return (
    <>
      <PageHeader
        title={all ? "프로젝트 관리" : "모니터"}
        navigation={!all && <StatusTabs />}
      >
        {!all && (
          <div className="boardControl">
            <span className="projectTotal">프로젝트 {list.length}개</span>
            {control}
          </div>
        )}
        {!all && (
          <button aria-label="목록 새로고침" onClick={reload}>
            <Icon name="refresh" />
          </button>
        )}
        {all && (
          <a href="#register" className="button primary">
            <Icon name="add" />
            프로젝트 등록
          </a>
        )}
      </PageHeader>
      {loadAlert}
      {enabled.length > 0 && <Schedule entries={enabled} paused={d.paused} />}
      {!list.length ? (
        <Empty>
          <h2>표시할 프로젝트가 없습니다</h2>
          {all ? (
            <p>프로젝트를 등록한 뒤 첫 경로를 수동으로 확인하세요.</p>
          ) : (
            <a className="link" href="#services">
              프로젝트 관리로 이동
            </a>
          )}
        </Empty>
      ) : !all ? (
        checks.length ? (
          <Overview
            loadAlert={loadAlert}
            checks={checks.map(({ s, e }) => ({
              s,
              e,
              stale: stale(e, s),
              summary: e.awaitingAutomatic
                ? "수동 정상 · 자동 재확인 대기"
                : e.latest
                  ? outcome(e.latest)
                  : "관측 기록 없음",
            }))}
            changes={
              d.changes.length > 0 && (
                <>
                  <button popoverTarget="recentChanges">
                    최근 변화 {d.changes.length}
                  </button>
                  <div popover="auto" id="recentChanges">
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
                              {service.project.name} ·{" "}
                              {service.project.environment}
                            </b>
                            <code>{endpoint.path}</code>
                            <span>{outcome(r)}</span>
                            {time(r.at)}
                          </a>
                        );
                      })}
                    </div>
                  </div>
                </>
              )
            }
          />
        ) : (
          <Empty>
            등록된 관측 경로가 없습니다.
            <a className="link" href="#services">
              프로젝트 관리
            </a>
          </Empty>
        )
      ) : (
        <ProjectList
          d={d}
          list={list}
          enabled={new Set(enabled.map(({ e }) => e.id))}
          control={control}
        />
      )}
    </>
  );
}
function ProjectList({
  d,
  list,
  enabled,
  control,
}: {
  d: Data;
  list: Entry[][];
  enabled: Set<number>;
  control: ReactNode;
}) {
  const [slot, capacity] = useCapacity();
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState("");
  const rows = list.map((entries) => {
    const checks = targets(entries);
    const states = new Set(
      entries.flatMap((s) =>
        s.endpoints.length ? s.endpoints.map((e) => state(s, e)) : [state(s)],
      ),
    );
    return { entries, checks, states };
  });
  const filtered = rows.filter((row) => !filter || row.states.has(filter));
  const pages = Math.max(1, Math.ceil(filtered.length / capacity));
  const current = Math.min(page, pages - 1);
  const start = current * capacity;
  const columns = categories.filter((c) =>
    rows.some((row) => row.checks.some(({ e }) => e.kind === c.kind)),
  );
  return (
    <>
      <div className="manageSummary">
        <span>
          프로젝트 {list.length}개 · 관측 대상{" "}
          {rows.reduce((n, row) => n + row.checks.length, 0)}개
        </span>
        <div className="boardControl">{control}</div>
      </div>
      <div ref={slot} className="projectSlot">
        <div className="projectTable">
          <div className="projectRow projectHeading">
            <label className="stateFilter">
              {filter || "프로젝트"}
              <Icon name="down" />
              <select
                aria-label="프로젝트 상태 필터"
                value={filter}
                onChange={(ev) => {
                  setFilter(ev.target.value);
                  setPage(0);
                }}
              >
                <option value="">전체 프로젝트</option>
                {["정상", "주의", "실패", "미확인", "일시중지", "보관"].map(
                  (t) => {
                    const count = rows.filter((row) =>
                      row.states.has(t),
                    ).length;
                    return count || filter === t ? (
                      <option key={t} value={t}>
                        {t} ({count})
                      </option>
                    ) : null;
                  },
                )}
              </select>
            </label>
            <span>관측 대상</span>
            <span>자동 관측</span>
            <span>관리</span>
          </div>
          {filtered
            .slice(start, start + capacity)
            .map(({ entries, checks, states }) => {
              const first = entries[0],
                p = first.project;
              const envs = [
                ...new Set(entries.map((s) => s.project.environment)),
              ].join(" · ");
              const active = checks.filter(({ e }) => enabled.has(e.id)).length;
              const label =
                states.size === 1 &&
                (states.has("보관") || states.has("일시중지"))
                  ? state(first)
                  : null;
              return (
                <a
                  className="projectRow serviceCard"
                  key={p.projectId}
                  href={"#service/" + first.id}
                >
                  <span className="projectName">
                    <strong title={p.name}>{p.name}</strong>
                    <small title={envs}>
                      {envs}
                      {label && " · " + label}
                    </small>
                  </span>
                  <span className="projectKinds" data-columns={columns.length}>
                    {!checks.length ? (
                      <span>대상 없음</span>
                    ) : (
                      columns.map((c) => {
                        const n = checks.filter(
                          ({ e }) => e.kind === c.kind,
                        ).length;
                        return n ? (
                          <span key={c.kind} className="kindLabel">
                            {c.title}
                            {n > 1 && " ×" + n}
                          </span>
                        ) : (
                          <span key={c.kind} aria-hidden="true">
                            —
                          </span>
                        );
                      })
                    )}
                  </span>
                  <span
                    className="autoCount"
                    data-live={active > 0 && !d.paused}
                    aria-label={
                      "자동 관측 " + active + " / " + checks.length + "개"
                    }
                  >
                    {active} / {checks.length}개
                  </span>
                  <span
                    className="manageLink"
                    role="img"
                    aria-label="설정"
                    title={p.name + " 설정"}
                  >
                    <Icon name="settings" />
                  </span>
                </a>
              );
            })}
          {!filtered.length && <Empty>조건에 맞는 프로젝트가 없습니다.</Empty>}
          <div className="projectFoot">
            <span>
              {filtered.length
                ? start + 1 + "–" + Math.min(start + capacity, filtered.length)
                : 0}{" "}
              / {filtered.length}개
            </span>
            {pages > 1 && (
              <div className="pager">
                <button
                  aria-label="이전 페이지"
                  disabled={!current}
                  onClick={() => setPage(current - 1)}
                >
                  <Icon name="back" />
                </button>
                <span>
                  {current + 1}/{pages}
                </span>
                <button
                  aria-label="다음 페이지"
                  disabled={current === pages - 1}
                  onClick={() => setPage(current + 1)}
                >
                  <Icon name="arrow" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
function Register({
  d,
  act,
  parent,
}: {
  d: Data;
  act: Action;
  parent?: Entry;
}) {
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
      <PageHeader
        title={
          parent ? parent.project.name + " · 환경·주소 추가" : "프로젝트 등록"
        }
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
            {
              ...Object.fromEntries(f),
              origin,
              environment,
              projectId: parent?.project.projectId,
            },
            "POST",
            (id) => "service/" + id,
          );
        }}
      >
        <label>
          프로젝트명
          <input
            required
            name="name"
            maxLength={60}
            defaultValue={parent?.project.name}
            readOnly={!!parent}
          />
        </label>
        <label>
          프로젝트 유형
          <input
            required
            name="category"
            maxLength={32}
            defaultValue={parent?.project.category}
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
            defaultValue={parent?.project.project}
            readOnly={!!parent}
            maxLength={200}
            placeholder="https://github.com/owner/repo"
          />
        </label>
        <div className="opActions">
          <a
            className="button"
            href={parent ? "#service/" + parent.id : "#services"}
          >
            취소
          </a>
          <button className="primary">등록</button>
        </div>
      </form>
    </>
  );
}
type ServiceProps = { d: Data; s: Entry; act: Action };
function Service({ d, s, act }: ServiceProps) {
  const p = s.project;
  const entries = d.services.filter((x) => x.project.projectId === p.projectId);
  const envs = [...new Set(entries.map((x) => x.project.environment))];
  const items = targets(entries);
  const [tab, setTab] = useState<"targets" | "settings">("targets");
  const [editing, edit] = useState(false);
  const [confirming, confirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [adding, add] = useState(false);
  const available = entries.flatMap((entry) =>
    d.routes
      .filter(
        (r) =>
          entry.state === "ACTIVE" &&
          r.environment === entry.project.environment &&
          r.origin === entry.project.origin &&
          !entry.endpoints.some((e) => e.path === r.path),
      )
      .map((route) => ({ entry, route })),
  );
  const addAddress = (
    <a className="button" href={"#register/" + s.id}>
      환경·주소 추가
    </a>
  );
  return (
    <>
      <a
        className="opBack"
        aria-label="프로젝트 목록으로 돌아가기"
        href="#services"
      >
        <Icon name="back" />
        프로젝트 관리
      </a>
      <header className="opHead projectTitle">
        <div>
          <h1 lang={/[가-힣]/.test(p.name) ? "ko" : "en"}>{p.name}</h1>
          {envs.map((env) => (
            <span key={env}>{env}</span>
          ))}
        </div>
        <button
          onClick={() => {
            setTab("settings");
            edit(true);
          }}
        >
          프로젝트 수정
        </button>
      </header>
      <nav className="projectTabs" aria-label="프로젝트 상세">
        <button
          aria-pressed={tab === "targets"}
          onClick={() => {
            setTab("targets");
            edit(false);
          }}
        >
          관측 대상
        </button>
        <button
          aria-pressed={tab === "settings"}
          onClick={() => setTab("settings")}
        >
          기본 설정
        </button>
      </nav>
      {d.paused && (
        <p>
          전체 자동 관측이 일시중지되었습니다.{" "}
          <a href="#services" className="link">
            프로젝트 관리에서 재개
          </a>
        </p>
      )}
      {tab === "targets" ? (
        <>
          <section className="opList targetList">
            <header>
              <h2>관측 대상 {items.length}개</h2>
              <button aria-expanded={adding} onClick={() => add(!adding)}>
                {adding ? (
                  "취소"
                ) : (
                  <>
                    <Icon name="add" />
                    관측 대상 추가
                  </>
                )}
              </button>
            </header>
            {adding && (
              <div className="targetAdd">
                {available.length ? (
                  <form
                    className="opActions"
                    onSubmit={async (ev) => {
                      ev.preventDefault();
                      const { entry, route } =
                        available[
                          Number(new FormData(ev.currentTarget).get("path"))
                        ];
                      if (
                        await act("services/" + entry.id + "/endpoints", {
                          path: route.path,
                          kind: route.kind,
                        })
                      )
                        add(false);
                    }}
                  >
                    <select name="path" aria-label="허용 경로">
                      {available.map(({ entry, route }, i) => (
                        <option key={entry.id + route.path} value={i}>
                          {route.environment} · {kinds[route.kind]} ·{" "}
                          {route.origin}
                          {route.path}
                        </option>
                      ))}
                    </select>
                    <button className="primary">경로 추가</button>
                  </form>
                ) : (
                  <p>
                    추가할 수 있는 경로가 없습니다. 새 경로는 monitor.local에
                    허용한 뒤 서버를 다시 시작하세요.
                  </p>
                )}
                {addAddress}
              </div>
            )}
            {!items.length && !adding && (
              <Empty>등록된 관측 대상이 없습니다.</Empty>
            )}
            {items.map(({ s, e }) => (
              <Target
                key={e.id + ":" + e.minutes}
                d={d}
                s={s}
                e={e}
                act={act}
                multi={envs.length > 1}
              />
            ))}
          </section>
          {entries.some(
            (x) =>
              x.project.environment === "Local" &&
              x.project.origin === "http://127.0.0.1:8080",
          ) && (
            <p className="selfNote">
              이 서버의 자체 관측입니다. 서버가 꺼진 동안에는 확인할 수
              없습니다.
            </p>
          )}
        </>
      ) : (
        <>
          <section className="opList projectSettings">
            <header>
              <h2>프로젝트 정보</h2>
              <a className="link" href={"#observations/" + s.id}>
                프로젝트 관측 기록
              </a>
            </header>
            {editing ? (
              <form
                className="projectEdit"
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  if (
                    await act(
                      "projects/" + p.projectId,
                      Object.fromEntries(new FormData(ev.currentTarget)),
                      "PUT",
                    )
                  )
                    edit(false);
                }}
              >
                <label>
                  프로젝트명
                  <input
                    autoFocus
                    name="name"
                    required
                    maxLength={60}
                    defaultValue={p.name}
                  />
                </label>
                <label>
                  프로젝트 링크
                  <input
                    name="project"
                    type="url"
                    placeholder="https://github.com/owner/repo"
                    maxLength={200}
                    defaultValue={p.project}
                  />
                </label>
                <div className="opActions">
                  <button type="button" onClick={() => edit(false)}>
                    취소
                  </button>
                  <button className="primary">저장</button>
                </div>
              </form>
            ) : (
              <div className="opLine">
                <strong>{p.name}</strong>
                {p.project && (
                  <a
                    className="link"
                    href={p.project}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {p.project} ↗
                  </a>
                )}
              </div>
            )}
          </section>
          <section className="opList projectSettings">
            <header>
              <h2>환경·주소</h2>
              {addAddress}
            </header>
            {entries.map((x) => (
              <Origin key={x.id} d={d} s={x} act={act} />
            ))}
          </section>
          <div className="projectRemoval">
            <button onClick={() => confirm(true)}>프로젝트 삭제</button>
          </div>
          {confirming && (
            <Dialog
              title="프로젝트 삭제"
              busy={removing}
              close={() => confirm(false)}
            >
              <p>
                <strong>{p.name}</strong> 프로젝트를 MAPI에서 삭제할까요?
              </p>
              <p>
                모든 환경의 관측이 중단됩니다. 기존 관측 기록과 실제 서비스는
                유지됩니다.
              </p>
              <footer>
                <button disabled={removing} onClick={() => confirm(false)}>
                  취소
                </button>
                <button
                  className="confirmRemoval"
                  disabled={removing}
                  onClick={async () => {
                    setRemoving(true);
                    if (
                      !(await act(
                        "projects/" + p.projectId,
                        undefined,
                        "DELETE",
                        () => "services",
                      ))
                    ) {
                      setRemoving(false);
                      confirm(false);
                    }
                  }}
                >
                  삭제
                </button>
              </footer>
            </Dialog>
          )}
        </>
      )}
    </>
  );
}

function checkTime(at: string) {
  const stamp = time(at);
  return stamp.slice(0, 5) === time(new Date().toISOString()).slice(0, 5)
    ? stamp.slice(-8)
    : stamp.slice(0, 11);
}

function dailyEstimate(
  d: Data,
  service: Entry,
  endpoint: Endpoint,
  minutes: number,
) {
  const calls = (n: number) => (n > 0 ? Math.ceil(1440 / n) : 0);
  const path = calls(minutes);
  const limit = policyFor(d, service, endpoint)?.dailyLimit;
  let total = path;
  for (const s of d.services) {
    if (
      s.project.origin !== service.project.origin ||
      s.state !== "ACTIVE" ||
      (!s.automatic && s.id !== service.id)
    )
      continue;
    for (const e of s.endpoints) {
      if (e.id !== endpoint.id && e.verified && policyFor(d, s, e)?.automatic)
        total += calls(e.minutes);
    }
  }
  const over =
    (limit !== undefined && path > limit) ||
    (d.originLimit !== undefined && total > d.originLimit);
  const label =
    "하루 예상 · 경로 " +
    path +
    "/" +
    (limit ?? "–") +
    "회 · 주소 합계 " +
    total +
    "/" +
    (d.originLimit ?? "–") +
    "회";
  return { over, label };
}

function Target({
  d,
  s,
  e,
  act,
  multi,
}: ServiceProps & { e: Endpoint; multi: boolean }) {
  const r = e.latest,
    policy = policyFor(d, s, e);
  const blocked = !!s.blocked && Date.parse(s.blocked) > Date.now();
  const active = s.state === "ACTIVE";
  const editable = active && policy?.automatic && e.verified;
  const enabled = !!(editable && s.automatic && e.minutes);
  const held =
    !s.automatic &&
    s.endpoints.some((other) => other.id !== e.id && other.minutes);
  const [open, setOpen] = useState(false);
  const [editEnabled, setEditEnabled] = useState(enabled);
  const [draft, setDraft] = useState(
    e.minutes ||
      Math.max(
        e.kind === "WEB" ? 30 : e.kind === "HEALTH" ? 15 : 60,
        Math.ceil(1440 / (policy?.dailyLimit || 1440)),
      ),
  );
  const minutes = draft;
  const [customMinutes, setCustomMinutes] = useState(String(minutes));
  const estimate = dailyEstimate(
    d,
    s,
    e,
    open ? (editEnabled ? Number(customMinutes) : 0) : minutes,
  );
  const changed = enabled && draft !== e.minutes;
  const save = async (n: number, enable: boolean) => {
    if (await act("endpoints/" + e.id, { minutes: n, enable }, "PUT")) {
      setDraft(n || minutes);
      setOpen(false);
    }
  };
  const title = categories.find((c) => c.kind === e.kind)?.title;
  const info = !active
    ? "기본 설정에서 주소 상태를 확인하세요."
    : !policy
      ? "허용 해제됨 · monitor.local의 환경과 경로를 확인하세요."
      : !policy.automatic
        ? "수동 전용"
        : !e.verified
          ? "수동 관측 성공 후 자동 설정 가능"
          : held
            ? "기본 설정에서 주소의 자동 관측을 켜세요."
            : null;
  return (
    <article className="opEndpoint">
      <div className="targetTitle">
        <h3>{title}</h3>
        {multi && <small>{s.project.environment}</small>}
        <Dot text={state(s, e)} />
      </div>
      <code>
        {s.project.origin}
        {e.path}
      </code>
      {r?.failure && (
        <p className="opError">
          {r.failure === "HTTP_ERROR" && r.status ? r.status + " · " : ""}
          {errors[r.failure] || r.failure}
        </p>
      )}
      {e.awaitingAutomatic && <p>수동 정상 · 자동 재확인 대기</p>}
      {blocked && <p>호출 대기 · {time(s.blocked!)}까지</p>}
      {policy && e.used >= policy.dailyLimit && (
        <p>오늘 호출 예산을 모두 사용했습니다.</p>
      )}
      {r && (r.changed || r.scopeChanged || r.attempts > 1 || stale(e, s)) && (
        <p>
          {outcome(r)}
          {stale(e, s) && " · 오래된 관측"}
        </p>
      )}
      <div className="targetControls">
        {editable && (
          <>
            <button
              role="switch"
              aria-checked={enabled}
              className="autoSwitch"
              disabled={held || open}
              onClick={() => save(enabled ? 0 : minutes, !enabled)}
            >
              자동 관측
              <span />
            </button>
            <select
              aria-label="자동 주기"
              disabled={held || open || (!enabled && e.minutes > 0)}
              value={minutes}
              onChange={(ev) => {
                const n = Number(ev.target.value);
                setDraft(n);
              }}
            >
              {[...new Set([5, 15, 30, 60, 120, 360, 720, 1440, minutes])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option value={n} key={n}>
                    {n}분
                  </option>
                ))}
            </select>
            {changed && !open && (
              <>
                <button className="primary" onClick={() => save(draft, true)}>
                  주기 저장
                </button>
                <button onClick={() => setDraft(e.minutes)}>취소</button>
              </>
            )}
          </>
        )}
        {info && <span>{info}</span>}
        {r ? (
          <a
            className="lastCheck"
            href={"#observation/" + r.id}
            title={time(r.at) + " · " + outcome(r)}
          >
            최근 관측 <time dateTime={r.at}>{checkTime(r.at)}</time>
          </a>
        ) : (
          <span>관측 기록 없음</span>
        )}
        {enabled && !d.paused && e.due && (
          <span className="nextCheck">
            다음 확인{" "}
            <time dateTime={e.due} title={time(e.due)}>
              {checkTime(e.due)}
            </time>
          </span>
        )}
        <div className="opActions">
          <button
            disabled={
              !active || !policy || blocked || e.used >= policy.dailyLimit
            }
            onClick={() => act("endpoints/" + e.id + "/check", {})}
          >
            지금 관측
          </button>
          <button
            aria-expanded={open}
            onClick={() => {
              setEditEnabled(enabled);
              setCustomMinutes(String(minutes));
              setOpen(!open);
            }}
          >
            {open ? "닫기" : editable && !held ? "수정" : "상세"}
          </button>
        </div>
      </div>
      {editable && !held && (
        <div className="dailyEstimate" aria-live="polite">
          <span data-over={estimate.over}>
            {estimate.label}
            {estimate.over && " · 한도 초과"}
          </span>
          {(open || changed || estimate.over || !enabled) && (
            <div>
              수동 호출과 재시도도 차감됩니다. 매일 0시(한국 시간)에
              초기화됩니다.
            </div>
          )}
        </div>
      )}
      {open && (
        <div className="targetMore">
          {editable && !held && (
            <form
              className="opActions"
              onSubmit={(ev) => {
                ev.preventDefault();
                const data = new FormData(ev.currentTarget);
                void save(
                  data.has("enabled") ? Number(data.get("minutes")) : 0,
                  data.has("enabled"),
                );
              }}
            >
              <label>
                <input
                  type="checkbox"
                  name="enabled"
                  checked={editEnabled}
                  onChange={(ev) => setEditEnabled(ev.target.checked)}
                />{" "}
                자동 관측
              </label>
              <label>
                주기{" "}
                <input
                  name="minutes"
                  disabled={!editEnabled}
                  type="number"
                  min={5}
                  max={1440}
                  required
                  value={customMinutes}
                  onChange={(ev) => setCustomMinutes(ev.target.value)}
                />{" "}
                분
              </label>
              <button className="primary" disabled={!enabled && !editEnabled}>
                저장
              </button>
            </form>
          )}
          {policy && (
            <p>
              오늘 {e.used}/{policy.dailyLimit}회 · 제한{" "}
              {policy.timeoutMs / 1000}초
            </p>
          )}
          {r && (
            <p>
              {time(r.at)} · {outcome(r)}
            </p>
          )}
          {!r?.failure && e.lastFailure && e.failedAt && (
            <p>
              {e.lastFailure === "BODY_TOO_LARGE"
                ? "최근 부분 수신"
                : "최근 실패"}{" "}
              {time(e.failedAt)} · {short[e.lastFailure] || e.lastFailure}
            </p>
          )}
          <div className="opLine">
            {r && (
              <a className="link" href={"#observation/" + r.id}>
                {e.kind === "WEB" ? "접근 기록" : "응답 분석"}
              </a>
            )}
            <a className="link" href={"#observations/" + s.id + "/" + e.id}>
              관측 기록
            </a>
          </div>
        </div>
      )}
    </article>
  );
}
function Origin({ d, s, act }: { d: Data; s: Entry; act: Action }) {
  const p = s.project,
    active = s.state === "ACTIVE";
  const routes = d.routes.filter(
    (r) => r.environment === p.environment && r.origin === p.origin,
  );
  function settings(state: string, automatic = false) {
    act("services/" + s.id, { state, automatic }, "PUT");
  }
  return (
    <div className="originSettings">
      <div className="opLine">
        <strong>
          {p.environment} · {p.category}
        </strong>
        <code>{p.origin}</code>
        {p.description && <p>{p.description}</p>}
        {routes.some((r) => r.automatic) && (
          <span>자동 관측 · {s.automatic ? "켬" : "끔"}</span>
        )}
      </div>
      {active &&
        !s.automatic &&
        s.endpoints
          .filter((e) => e.minutes > 0)
          .map((e) => {
            const estimate = dailyEstimate(d, s, e, e.minutes);
            return (
              <p key={e.id} className="dailyEstimate">
                <span data-over={estimate.over}>
                  {e.path} · {estimate.label}
                  {estimate.over && " · 한도 초과"}
                </span>
              </p>
            );
          })}
      {!s.endpoints.length && (
        <p>
          {routes.length
            ? "등록한 경로가 없습니다."
            : "monitor.local에 허용 경로를 지정한 뒤 서버를 다시 시작하세요."}
        </p>
      )}
      <div className="opActions">
        {(s.automatic || routes.some((r) => r.automatic)) && (
          <button
            disabled={
              !active ||
              (!s.automatic && !s.endpoints.some((e) => e.minutes > 0))
            }
            onClick={() => settings("ACTIVE", !s.automatic)}
          >
            자동 관측 {s.automatic ? "끄기" : "켜기"}
          </button>
        )}
        <button onClick={() => settings(active ? "PAUSED" : "ACTIVE")}>
          {active ? "일시중지" : s.state === "ARCHIVED" ? "복원" : "관측 재개"}
        </button>
        {s.state !== "ARCHIVED" && (
          <button onClick={() => settings("ARCHIVED")}>주소 보관</button>
        )}
      </div>
    </div>
  );
}
const periods: Record<string, string> = {
  1: "최근 24시간",
  7: "최근 7일",
  30: "최근 30일",
  0: "전체 기간",
};
const results = { all: "전체", success: "성공", failure: "실패" };
function History({
  d,
  service,
  endpoint,
}: {
  d: Data;
  service: string;
  endpoint: string;
}) {
  // Keep deleted services in d for historical rows and comparison links only.
  const filterServices = d.services.filter((s) => s.state !== "DELETED");
  // Freeze the highest recorded ID across pages, even while the scheduler runs.
  const latestId = () =>
    targets(d.services).reduce(
      (id, { e }) => Math.max(id, e.latest?.id ?? 0),
      0,
    );
  const [query, set] = useState(() => ({
    maxId: latestId(),
    asOf: Date.now(),
    project: String(
      d.services.find((s) => s.id === Number(service))?.project.projectId ?? "",
    ),
    environment: "",
    type: "",
    endpoint,
    result: "all",
    period: "1",
    start: "",
    end: "",
    ascending: "false",
  }));
  const [slot, capacity, measured] = useCapacity(30);
  const [offset, move] = useState(0);
  const [picked, pick] = useState<Run[]>([]);
  const [comparing, compare] = useState(false);
  const compareButton = useRef<HTMLButtonElement>(null);
  function cancelComparison() {
    compare(false);
    pick([]);
    compareButton.current?.focus();
  }
  const [record, openRecord] = useState<Run>();
  useEffect(() => {
    if (!comparing || record) return;
    function cancel(ev: KeyboardEvent) {
      if (ev.key === "Escape" && !document.querySelector(":popover-open"))
        cancelComparison();
    }
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [comparing, record]);
  const page = Math.floor(offset / capacity);
  function change(patch: Partial<typeof query>) {
    set({ ...query, maxId: latestId(), asOf: Date.now(), ...patch });
    openRecord(undefined);
    pick([]);
    move(0);
  }
  // A selected service can disappear during a background refresh.
  if (
    (query.project &&
      !filterServices.some(
        (s) => s.project.projectId === Number(query.project),
      )) ||
    (query.endpoint &&
      !filterServices.some((s) =>
        s.endpoints.some((e) => e.id === Number(query.endpoint)),
      ))
  ) {
    change({ project: "", endpoint: "", environment: "", type: "" });
  }
  const params = new URLSearchParams({
    result: query.result,
    ascending: query.ascending,
    maxId: String(query.maxId),
    withTotal: "true",
    size: String(capacity),
    page: String(page),
  });
  if (query.project) params.set("project", query.project);
  if (query.type) params.set(query.type in kinds ? "kind" : "type", query.type);
  if (query.environment) params.set("environment", query.environment);
  if (query.endpoint) params.set("endpoint", query.endpoint);
  if (Number(query.period) > 0)
    params.set(
      "from",
      new Date(query.asOf - Number(query.period) * 86400000).toISOString(),
    );
  if (query.start) params.set("from", query.start + "T00:00:00+09:00");
  if (query.end)
    params.set(
      "until",
      new Date(
        Date.parse(query.end + "T00:00:00+09:00") + 86400000,
      ).toISOString(),
    );
  const {
    data: resultPage,
    previous,
    error,
  } = useData<{ items: Run[]; total: number }>(
    "monitor/history?" + params,
    measured,
  );
  const data = resultPage ?? previous;
  const pending = !!previous;
  const pages = Math.ceil((data?.total ?? 0) / capacity);
  const inProject = filterServices.filter(
    (s) => !query.project || s.project.projectId === Number(query.project),
  );
  const available = targets(inProject);
  const es = available.filter(
    ({ s, e }) =>
      (!query.environment || s.project.environment === query.environment) &&
      (!query.type ||
        e.observationType === query.type ||
        e.kind === query.type),
  );
  const types = categories.filter((c) =>
    available.some(
      ({ s, e }) =>
        e.kind === c.kind &&
        (!query.environment || s.project.environment === query.environment),
    ),
  );
  const selected = es.find(({ e }) => e.id === Number(query.endpoint));
  const ids = picked.map((r) => r.id).sort((a, b) => a - b);
  const chips = [
    { label: "환경", value: query.environment, clear: { environment: "" } },
    {
      label: "유형",
      value: kinds[query.type] ?? query.type,
      clear: { type: "" },
    },
    {
      label: "경로",
      value: selected && selected.s.project.name + " " + selected.e.path,
      clear: { endpoint: "" },
    },
    {
      label: "결과",
      value: query.result === "change" && "구조·범위 변화",
      clear: { result: "all" },
    },
  ].filter((c) => c.value);
  const clearDetails = {
    environment: "",
    type: "",
    endpoint: "",
    ...(query.result === "change" ? { result: "all" } : {}),
  };
  const custom = query.start || query.end;
  return (
    <>
      <PageHeader title="모니터" navigation={<StatusTabs history />}>
        <button
          ref={compareButton}
          aria-pressed={comparing}
          onClick={() => {
            if (comparing) cancelComparison();
            else {
              openRecord(undefined);
              compare(true);
            }
          }}
        >
          {comparing ? "비교 취소" : "기록 비교"}
        </button>
      </PageHeader>
      <div className="historyTools">
        <label className="projectChoice">
          <span>프로젝트</span>
          <select
            aria-label="프로젝트"
            value={query.project}
            onChange={(e) =>
              change({
                project: e.target.value,
                type: "",
                environment: "",
                endpoint: "",
              })
            }
          >
            <option value="">전체</option>
            {projects(filterServices).map(([s]) => (
              <option key={s.id} value={s.project.projectId}>
                {s.project.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="periodChoice"
          popoverTarget="historyPeriod"
          aria-label={"기간 " + (custom ? "직접 지정" : periods[query.period])}
        >
          <Icon name="calendar" />
          <span>기간</span>
          {custom ? "직접 지정" : periods[query.period]}
          <Icon name="down" />
        </button>
        <div
          className="historyPopup periodPopup"
          id="historyPeriod"
          popover="auto"
          aria-label="조회 기간"
        >
          {Object.entries(periods).map(([v, label]) => (
            <button
              key={v}
              aria-pressed={!custom && query.period === v}
              popoverTarget="historyPeriod"
              popoverTargetAction="hide"
              onClick={() => change({ period: v, start: "", end: "" })}
            >
              {label}
            </button>
          ))}
          <label>
            시작일
            <input
              type="date"
              value={query.start}
              max={query.end}
              onChange={(e) => change({ period: "0", start: e.target.value })}
            />
          </label>
          <label>
            종료일
            <input
              type="date"
              value={query.end}
              min={query.start}
              onChange={(e) => change({ period: "0", end: e.target.value })}
            />
          </label>
        </div>
        <div className="resultChoices" role="group" aria-label="결과">
          {Object.entries(results).map(([v, label]) => (
            <button
              key={v}
              aria-pressed={query.result === v}
              onClick={() => change({ result: v })}
            >
              {label}
            </button>
          ))}
        </div>
        <button className="filterToggle" popoverTarget="historyFilters">
          <Icon name="filter" />
          필터{chips.length > 0 && <span>{chips.length}</span>}
        </button>
        <div
          className="historyPopup opFilters"
          id="historyFilters"
          popover="auto"
          aria-label="상세 필터"
        >
          <label>
            실행 환경
            <select
              value={query.environment}
              onChange={(e) =>
                change({ environment: e.target.value, endpoint: "" })
              }
            >
              <option value="">전체</option>
              {[...new Set(inProject.map((s) => s.project.environment))].map(
                (env) => (
                  <option key={env}>{env}</option>
                ),
              )}
            </select>
          </label>
          <label>
            관측 유형
            <select
              value={query.type}
              onChange={(e) => change({ type: e.target.value, endpoint: "" })}
            >
              <option value="">전체</option>
              {[...new Set(available.map(({ e }) => e.observationType))].map(
                (type) => (
                  <option key={type}>{type}</option>
                ),
              )}
              <optgroup label="세부 유형">
                {[...new Set(available.map(({ e }) => e.kind))].map((kind) => (
                  <option key={kind} value={kind}>
                    {kinds[kind]}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <label>
            엔드포인트
            <select
              className="endpointFilter"
              title={selected && selected.s.project.origin + selected.e.path}
              value={query.endpoint}
              onChange={(e) => change({ endpoint: e.target.value })}
            >
              <option value="">전체</option>
              {es.map(
                ({
                  s: {
                    project: { name, environment, origin },
                  },
                  e: { id, path },
                }) => (
                  <option
                    key={id}
                    value={id}
                    aria-label={
                      name + " · " + environment + " " + origin + path
                    }
                  >
                    <span data-environment={environment}>{name}</span>{" "}
                    <span data-origin={origin}>{path}</span>
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="changeOnly">
            <input
              type="checkbox"
              checked={query.result === "change"}
              onChange={(e) =>
                change({ result: e.target.checked ? "change" : "all" })
              }
            />
            구조·범위 변화만
          </label>
        </div>
      </div>
      {(chips.length > 0 || custom) && (
        <div className="historyChips">
          <div>
            {custom && (
              <button
                onClick={() => change({ start: "", end: "" })}
                aria-label="날짜 조건 삭제"
              >
                <span>
                  {query.start || "처음"} ~ {query.end || "현재"}
                </span>
                <Icon name="close" />
              </button>
            )}
            {chips.map(({ label, value, clear }) => (
              <button
                key={label}
                onClick={() => change(clear)}
                aria-label={label + " 조건 삭제"}
                title={label + ": " + value}
              >
                <span>
                  {label}: {value}
                </span>
                <Icon name="close" />
              </button>
            ))}
          </div>
          <button
            className="clearChips"
            onClick={() => change({ ...clearDetails, start: "", end: "" })}
          >
            모두 지우기
          </button>
        </div>
      )}
      <div className="historyRows" ref={slot} aria-busy={!resultPage && !error}>
        <div className="opList">
          {comparing ? (
            <div className="historyListHead compareHint" role="status">
              <span>
                {ids.length}/2 ·{" "}
                {ids.length === 0
                  ? "같은 경로의 기록 두 건을 선택하세요"
                  : ids.length === 1
                    ? "같은 경로만 선택할 수 있습니다"
                    : "선택 완료"}
              </span>
              {ids.length === 2 && (
                <a
                  className="button primary"
                  href={"#difference/" + ids.join("/")}
                >
                  두 실행 비교
                </a>
              )}
            </div>
          ) : (
            <div className="historyListHead">
              <div
                className="recordKinds"
                role="group"
                aria-label="관측 기록 유형"
              >
                {[{ kind: "", title: "전체" }, ...types].map(
                  ({ kind, title }) => (
                    <button
                      key={kind}
                      aria-pressed={query.type === kind}
                      onClick={() => change({ type: kind, endpoint: "" })}
                    >
                      {title}
                    </button>
                  ),
                )}
              </div>
              <span aria-live="polite">
                결과 {data ? data.total.toLocaleString("ko-KR") : "—"}건
              </span>
              <select
                aria-label="정렬"
                value={query.ascending}
                onChange={(e) => change({ ascending: e.target.value })}
              >
                <option value="false">최신순</option>
                <option value="true">과거순</option>
              </select>
            </div>
          )}
          {!data ? (
            <Wait error={error} />
          ) : !data.items.length ? (
            <Empty>조건에 맞는 관측이 없습니다.</Empty>
          ) : (
            data.items.map((r, index) => {
              const { service: s, endpoint: e } = find(d, r),
                checked = ids.includes(r.id);
              return (
                <RecordRow
                  pending={pending}
                  key={r.id}
                  id={r.id}
                  selectable={comparing}
                  checked={checked}
                  locked={
                    !checked &&
                    (picked.length === 2 ||
                      (!!picked.length && picked[0].endpoint !== r.endpoint))
                  }
                  onToggle={() =>
                    pick(
                      checked
                        ? picked.filter((x) => x.id !== r.id)
                        : [...picked, r],
                    )
                  }
                  href={"#observation/" + r.id}
                  current={record?.id === r.id}
                  open={() => {
                    move(page * capacity + index);
                    openRecord(r);
                  }}
                >
                  <div className="runIdentity">
                    <span
                      title={s.project.name + " · " + s.project.environment}
                    >
                      <b>{s.project.name}</b> · {s.project.environment}
                    </span>
                    <code title={e.path}>{e.path}</code>
                  </div>
                  <Dot text={result(r)} />
                  <div className="runSummary">
                    <span title={outcome(r)}>{outcome(r)}</span>
                    <p>
                      {e.kind === "JSON" ? "배포 · 공개 데이터" : kinds[e.kind]}{" "}
                      · {r.automatic ? "자동" : "수동"}
                    </p>
                  </div>
                  <time>{time(r.at)}</time>
                </RecordRow>
              );
            })
          )}
        </div>
      </div>
      {record && (
        <RecordPanel
          key={record.id}
          d={d}
          run={record}
          dismiss={() => openRecord(undefined)}
        />
      )}
      <nav className="historyPages" aria-label="관측 기록 페이지">
        {pages > 0 && (
          <RecordPager
            page={page}
            pages={pages}
            go={(n) => {
              openRecord(undefined);
              move(n * capacity);
            }}
          />
        )}
      </nav>
    </>
  );
}
function RecordPanel({
  d,
  run: r,
  dismiss,
}: {
  d: Data;
  run: Run;
  dismiss: () => void;
}) {
  const { service: s, endpoint: e } = find(d, r);
  const category = categories.find((c) => c.kind === e.kind);
  const web = e.kind === "WEB";
  const [tab, choose] = useState("개요");

  const detail = useData<Detail>(
    "monitor/history/" + r.id,
    tab === "응답 구조",
  );
  const comparison = useData<{ diff: Diff }>(
    "monitor/history/" + r.previous + "/compare?with=" + r.id,
    tab === "변경 사항" && !!r.previous,
  );
  return (
    <RecordDrawer
      label="관측 상세"
      title={s.project.name}
      dismiss={dismiss}
      status={r.status}
      ms={r.ms}
      subtitle={
        <>
          {s.project.environment} · {category?.title} ·{" "}
          <code title={s.project.origin + e.path}>GET {e.path}</code>
        </>
      }
    >
      {!web && (
        <div className="recordKinds" role="group" aria-label="상세 항목">
          {["개요", "응답 구조", ...(r.previous ? ["변경 사항"] : [])].map(
            (t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                onClick={() => choose(t)}
              >
                {t}
              </button>
            ),
          )}
        </div>
      )}
      <div className="recordBody" key={tab}>
        {tab === "개요" ? (
          <>
            {r.failure && (
              <p className="opError">
                {r.failure === "HTTP_ERROR" && r.status ? r.status + " · " : ""}
                {errors[r.failure] || r.failure}
              </p>
            )}
            <dl>
              <dt>관측 결과</dt>
              <dd>
                <Dot text={result(r)} />
              </dd>
              <dt>관측 유형</dt>
              <dd>{category?.title}</dd>
              <dt>환경</dt>
              <dd>{s.project.environment}</dd>
              <dt>관측 시각</dt>
              <dd>{time(r.at)} KST</dd>
              <dt>실행 방식</dt>
              <dd>{r.automatic ? "자동" : "수동"} 관측</dd>
              {category && (
                <>
                  <dt>목표 응답 시간</dt>
                  <dd>{category.goal} ms</dd>
                </>
              )}
              <dt>수신 크기</dt>
              <dd>
                {r.bytes.toLocaleString()} B{!r.complete && " (부분 수신)"}
              </dd>
              {r.attempts > 1 && (
                <>
                  <dt>시도 횟수</dt>
                  <dd>
                    {r.attempts}회 · 첫 응답 {r.firstStatus ?? "없음"}
                  </dd>
                </>
              )}
              {r.nextDue && (
                <>
                  <dt>실행 당시 다음 예정</dt>
                  <dd>{time(r.nextDue)} KST</dd>
                </>
              )}
            </dl>
          </>
        ) : tab === "응답 구조" ? (
          detail.data ? (
            <StoredShape shape={detail.data.shape} />
          ) : (
            <Wait error={detail.error} />
          )
        ) : comparison.data ? (
          <Changes diff={comparison.data.diff} />
        ) : (
          <Wait error={comparison.error} />
        )}
      </div>
      {r.previous && (
        <footer>
          <a className="button" href={"#difference/" + r.previous + "/" + r.id}>
            이전 {r.failure ? "실패" : "성공"} 관측과 비교
          </a>
        </footer>
      )}
    </RecordDrawer>
  );
}
function Changes({ diff }: { diff: Diff }) {
  return (
    <>
      {diff.coverage === "UNAVAILABLE" ? (
        <Empty>
          구조 미확인 · 분석 가능한 동일 경로의 성공끼리 또는 오류끼리
          비교하세요.
        </Empty>
      ) : (
        <>
          {diff.coverage === "PARTIAL" && (
            <p>부분 분석 · 확인 가능한 경로만 비교합니다.</p>
          )}
          <div className="opList">
            {diff.changes.length === 0 ? (
              <Empty>분석 범위 내에서 관찰한 변화가 없습니다.</Empty>
            ) : (
              diff.changes.map((c) => (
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
                    {c.before.join(", ") || "—"} → {c.after.join(", ") || "—"}
                  </span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </>
  );
}
function StoredShape({ shape }: { shape: Detail["shape"] }) {
  return (
    <>
      {shape ? (
        <>
          {shape.truncated && (
            <p>부분 분석 · 허용 목록 또는 분석 한도 밖의 필드가 있습니다.</p>
          )}
          <div className="opTree">
            <Tree nodes={shape.nodes} />
          </div>
        </>
      ) : (
        <Empty>구조를 확인할 수 없습니다.</Empty>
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
      {r.nextDue && <p>실행 당시 다음 예정 {time(r.nextDue)} KST</p>}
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
        ‹ 경로별 관측 기록
      </a>
      <PageHeader
        title={
          other
            ? "두 실행 비교"
            : e.kind === "WEB"
              ? "배포 접근 상태"
              : "응답 분석"
        }
        sub={
          s.project.name + " · " + s.project.environment + " · " + kinds[e.kind]
        }
      />
      <code>
        GET {s.project.origin}
        {e.path}
      </code>
      {e.kind === "WEB" ? (
        <>
          <div className="opPair">
            {[a, ...("diff" in data ? [data.after] : [])].map((x) => (
              <a key={x.run.id} href={"#observation/" + x.run.id}>
                <Facts r={x.run} />
              </a>
            ))}
          </div>
          <p>
            해당 주소의 HTML 접근 여부만 확인합니다. 빌드 결과나 백엔드 동작은
            확인하지 않습니다.
          </p>
        </>
      ) : "diff" in data ? (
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
          <Changes diff={data.diff} />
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
          <StoredShape shape={a.shape} />
        </>
      )}
    </>
  );
}
export function Operations({ route }: { route: string }) {
  const [page, id = "", other = ""] = route.split("/");
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [d, update] = useState<Data>(),
    [loadFailed, setLoadFailed] = useState(false);
  const latestLoad = useRef(0);
  async function load() {
    // The timer, a manual refresh and an update can overlap.
    const current = ++latestLoad.current;
    const history = ["observations", "observation", "difference"].includes(
      page,
    );
    let data: Data;
    try {
      data = await request<Data>(
        history ? "monitor?includeDeleted=true" : "monitor",
      );
    } catch {
      if (current === latestLoad.current) setLoadFailed(true);
      return;
    }
    if (current !== latestLoad.current) return;
    setLoadFailed(false);
    if (history) {
      data.services = data.services
        .filter(
          (s) => s.state !== "DELETED" || s.endpoints.some((e) => e.latest),
        )
        .map((s) =>
          s.state === "DELETED"
            ? {
                ...s,
                project: { ...s.project, name: s.project.name + " (삭제됨)" },
              }
            : s,
        );
    }
    update(data);
  }
  useEffect(() => {
    load();
    const interval = setInterval(() => {
      if (!document.hidden && page !== "register") load();
    }, 30000);
    return () => clearInterval(interval);
  }, [page]);
  const act: Action = async (path, body, method = "POST", next) => {
    if (busy) return false;
    lock(true);
    fail("");
    try {
      const id = await request<number>("monitor/" + path, method, body);
      if (next) location.hash = next(id);
      else await load();
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      lock(false);
    }
  };
  const service = d?.services.find((s) => s.id === Number(id));
  const isIndex = page === "overview" || page === "services";
  const loadAlert = loadFailed && (
    <div className="opSplit" role="alert">
      <span>
        {d
          ? "새로고침 실패 · 이전 정보를 표시합니다."
          : "모니터 정보를 불러오지 못했습니다."}
      </span>
      {(!d || page !== "overview") && (
        <button
          onClick={() => {
            if (!d) setLoadFailed(false);
            load();
          }}
        >
          다시 불러오기
        </button>
      )}
    </div>
  );
  return (
    <div className="ops">
      <main
        className={
          page === "observations"
            ? "pageFrame opsMain historyPage"
            : page === "overview"
              ? "pageFrame opsMain boardPage"
              : page === "services"
                ? "pageFrame opsMain managePage"
                : page === "service"
                  ? "pageFrame opsMain projectPage"
                  : "pageFrame opsMain"
        }
        aria-busy={busy}
      >
        {error && <div role="alert">{error}</div>}
        {(!d || !isIndex) && loadAlert}
        {!d ? (
          !loadFailed && <Wait />
        ) : isIndex ? (
          <Index
            d={d}
            act={act}
            all={page === "services"}
            loadAlert={loadAlert}
            reload={load}
          />
        ) : page === "register" ? (
          id && !service ? (
            <Empty>프로젝트가 없습니다.</Empty>
          ) : (
            <Register d={d} act={act} parent={service} />
          )
        ) : page === "service" ? (
          service ? (
            <Service
              key={service.project.projectId}
              d={d}
              s={service}
              act={act}
            />
          ) : (
            <Empty>프로젝트가 없습니다.</Empty>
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
