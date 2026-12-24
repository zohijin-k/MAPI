import { Selection } from "./Selection";
import { useViewState } from "./navigation";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { switchTheme } from "./transition";
import { Dialog, Icon, RecordPager } from "./Records";
import { request, time } from "./model";
import { PageHeader, Wait, useCapacity } from "./shared";
import { History, Explorer } from "./monitor/History";
import { ReportButton } from "./monitor/Report";
import { Briefing } from "./monitor/Briefing";
import { Diagnosis } from "./monitor/Diagnosis";
import { Overview } from "./monitor/Overview";
import { categories, stale, policyFor, verdict } from "./monitor/guidance";
import { agencyDown, faultText, handsOff } from "./monitor/outage";
import type { Data, Endpoint, Entry } from "./monitor/types";
import {
  Dot,
  Empty,
  StatusTabs,
  errors,
  find,
  kinds,
  outcome,
  projects,
  short,
  state,
  targets,
} from "./monitor/shared";
import mark from "./mark.svg?no-inline";
import wordmark from "./wordmark.svg?no-inline";

type Action = (
  path: string,
  body: unknown,
  method?: string,
  next?: (id: number) => string,
) => Promise<boolean>;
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
const modes = {
  dark: "다크 모드",
  light: "라이트 모드",
  system: "시스템 설정",
};
type Mode = keyof typeof modes;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function preference(): Mode {
  try {
    const stored = localStorage.getItem("mapiTheme");
    if (stored === "light" || stored === "system") return stored;
  } catch {
    // Keep the control usable when the web view disallows storage.
  }
  return "dark";
}
// In system mode let AppKit inherit the Mac appearance so matchMedia stays live.
const titleBar = document.createElement("meta");
titleBar.name = "theme-color";
function applyMode(mode: Mode) {
  if (mode === "system") {
    titleBar.remove();
  } else {
    titleBar.content = mode === "dark" ? "#101011" : "#ffffff";
    if (!titleBar.isConnected) document.head.append(titleBar);
  }
  document.documentElement.dataset.theme =
    mode === "system" ? (systemDark.matches ? "dark" : "light") : mode;
}
const initialMode = preference();
applyMode(initialMode);

export function Rail({ current }: { current: string }) {
  const page = current.split("/")[0];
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
  const paths = useRef(new Map<string, string>());
  const [leaving, leave] = useState("");
  useLayoutEffect(() => {
    // Modal editors and registration forms are transient destinations.
    if (!["register", "new", "edit"].includes(page))
      paths.current.set(section, current);
  }, [current, page, section]);
  const [mode, setMode] = useState<Mode>(initialMode);
  useEffect(() => {
    if (mode !== "system") return;
    const sync = () => applyMode("system");
    sync();
    systemDark.addEventListener("change", sync);
    return () => systemDark.removeEventListener("change", sync);
  }, [mode]);
  function choose(next: Mode) {
    if (next === mode) return;
    try {
      localStorage.setItem("mapiTheme", next);
    } catch {
      // A session-only change still works.
    }
    switchTheme(() => {
      applyMode(next);
      setMode(next);
    });
  }
  return (
    <>
      <header
        className="rail"
        onClickCapture={(event) => {
          if (
            event.button ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          const link = (event.target as Element).closest("a");
          if (!link) return;
          if (link.getAttribute("aria-current")) {
            const panel = document.querySelector(".workspacePanel");
            if (window.scrollY > 0 || (panel && panel.scrollTop > 0)) {
              event.preventDefault();
              panel?.scrollTo(0, 0);
              window.scrollTo(0, 0);
              return;
            }
          }
          if (
            link.hash !== location.hash &&
            document.querySelector("main form[data-edited]")
          ) {
            event.preventDefault();
            leave(link.hash);
          }
        }}
      >
        <a className="opsLogo" href="#overview">
          <picture>
            <source media="(max-width: 740px)" srcSet={mark} />
            <img src={wordmark} alt="MAPI" />
          </picture>
        </a>
        <nav aria-label="주 메뉴">
          <Selection capsule />
          {links.map(({ route, label, compact }) => (
            <a
              key={route}
              aria-label={label}
              title={label}
              data-compact={compact}
              href={
                "#" +
                (route === section
                  ? route
                  : (paths.current.get(route) ?? route))
              }
              aria-current={section === route ? "page" : undefined}
            >
              <span className="fullLabel">{label}</span>
              <span className="compactLabel">{compact}</span>
            </a>
          ))}
        </nav>
        <button
          aria-label="화면 모드"
          title={"화면 모드 · " + modes[mode]}
          popoverTarget="themePicker"
        >
          <Icon name={mode === "dark" ? "dark" : "light"} />
        </button>
      </header>
      <div
        id="themePicker"
        role="group"
        aria-label="화면 모드 선택"
        popover="auto"
      >
        {(Object.keys(modes) as Mode[]).map((item) => (
          <button
            key={item}
            aria-pressed={item === mode}
            popoverTarget="themePicker"
            popoverTargetAction="hide"
            onClick={() => choose(item)}
          >
            {modes[item]}
            {item === mode && <span aria-hidden="true">✓</span>}
          </button>
        ))}
      </div>
      {leaving && (
        <Dialog
          title="작성 중인 내용을 지울까요?"
          busy={false}
          close={() => leave("")}
        >
          <p>지금 이동하면 저장하지 않은 변경 사항이 사라져요.</p>
          <div className="opActions">
            <button
              onClick={() => {
                location.hash = leaving;
                leave("");
              }}
            >
              저장하지 않고 이동
            </button>
            <button className="primary" onClick={() => leave("")}>
              계속 작성
            </button>
          </div>
        </Dialog>
      )}
    </>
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
          className="closeButton"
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
// A refresh reads the local snapshot. The checkmark confirms this read,
// not the health of any of the monitored services.
function SnapshotRefresh({ reload }: { reload: () => Promise<boolean> }) {
  const [phase, set] = useState<"idle" | "loading" | "done">("idle");
  const running = useRef(false);
  useEffect(() => {
    if (phase !== "done") return;
    const timer = setTimeout(() => set("idle"), 1500);
    return () => clearTimeout(timer);
  }, [phase]);
  async function refresh() {
    if (running.current) return;
    running.current = true;
    set("loading");
    try {
      set((await reload()) ? "done" : "idle");
    } finally {
      running.current = false;
    }
  }
  const message =
    phase === "loading"
      ? "목록을 새로고치는 중"
      : phase === "done"
        ? "목록을 새로고쳤어요"
        : "";
  return (
    <button
      className="refreshButton"
      aria-label="목록 새로고침"
      aria-disabled={phase === "loading"}
      data-phase={phase}
      onClick={refresh}
      title={message || "목록 새로고침"}
    >
      <Icon key={phase} name={phase === "done" ? "done" : "refresh"} />
      <span role="status" className="visuallyHidden">
        {message}
      </span>
    </button>
  );
}

function lastResult(d: Data, { s, e }: ReturnType<typeof targets>[number]) {
  const goal = categories.find((c) => c.kind === e.kind)?.goal;
  if (!e.latest || !goal) return { state: "미확인", text: "기록 없음" };
  const state = stale(e, s) ? "미확인" : verdict(e.latest, goal);
  return {
    state: handsOff(d, s, e) ? "주의" : state,
    text:
      (agencyDown(d, s, e) ? "기관 장애" : state) + " · " + time(e.latest.at),
  };
}
function ManualPaths({
  d,
  entries,
}: {
  d: Data;
  entries: ReturnType<typeof targets>;
}) {
  const [open, show] = useState(false);
  return (
    <>
      <button aria-haspopup="dialog" onClick={() => show(true)}>
        수동 점검 {entries.length}개
      </button>
      {open && (
        <Dialog title="수동 점검" busy={false} close={() => show(false)}>
          <p>
            필요할 때 프로젝트에서 확인하세요. 이 경로는 자동 관측과 알림에서
            제외돼요.
          </p>
          <ul className="diagnosisRows">
            {entries.map(({ s, e }) => (
              <li key={e.id}>
                <b>
                  {s.project.name} · {s.project.environment}
                </b>
                <span data-result={lastResult(d, { s, e }).state}>
                  {lastResult(d, { s, e }).text}
                </span>
                <a className="link" href={"#service/" + s.id}>
                  {kinds[e.kind]} · {e.path}
                </a>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}

function Index({
  d,
  all,
  actionError,
  loadAlert,
  reload,
  act,
}: {
  d: Data;
  all: boolean;
  actionError: ReactNode;
  loadAlert: ReactNode;
  reload: () => Promise<boolean>;
  act: Action;
}) {
  const list = projects(
    d.services.filter((s) => all || s.state !== "ARCHIVED"),
  );
  const enabled = targets(d.services).filter(
    ({ s, e }) =>
      s.state === "ACTIVE" &&
      s.automatic &&
      e.verified &&
      e.minutes &&
      policyFor(d, s, e)?.automatic,
  );
  const paths = targets(list.flat());
  const scheduled = new Set(enabled.map(({ e }) => e.id));
  const manual = paths.filter(
    ({ s, e }) => s.state === "ACTIVE" && !scheduled.has(e.id),
  );
  const checks = enabled.length ? enabled : paths;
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
        <span>
          {!all && manual.length ? "수동 점검만 표시 중" : "자동 관측 0개"}
        </span>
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
            {manual.length > 0 && enabled.length > 0 ? (
              <ManualPaths d={d} entries={manual} />
            ) : (
              <span className="projectTotal">프로젝트 {list.length}개</span>
            )}
            {control}
            {!loadAlert && (
              <Diagnosis entries={enabled} d={d} reload={reload} />
            )}
            <ReportButton d={d} />
          </div>
        )}
        {!all && <SnapshotRefresh reload={reload} />}
        {all && (
          <a href="#register" className="button primary">
            <Icon name="add" />
            프로젝트 등록
          </a>
        )}
      </PageHeader>
      {actionError}
      {loadAlert}
      {enabled.length > 0 && <Schedule entries={enabled} paused={d.paused} />}
      {!all && enabled.length > 0 && (
        <Briefing d={d} paths={enabled} manual={manual} offline={!!loadAlert} />
      )}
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
            d={d}
            reload={reload}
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
        <ProjectList d={d} list={list} enabled={scheduled} control={control} />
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
  const [page, setPage] = useViewState("projects:page", 0);
  const [filter, setFilter] = useViewState("projects:filter", "");
  const rows = list.map((entries) => {
    const checks = targets(entries);
    const states = new Set(
      entries.flatMap((s) =>
        s.endpoints.length
          ? s.endpoints.map((e) => state(d, s, e))
          : [state(d, s)],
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
                  ? state(d, first)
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
                            <Icon name={c.kind} />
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
          {!filtered.length && (
            <Empty>
              조건에 맞는 프로젝트가 없습니다.{" "}
              <button
                className="plain"
                onClick={() => {
                  setFilter("");
                  setPage(0);
                }}
              >
                필터 지우기
              </button>
            </Empty>
          )}
          <div className="projectFoot">
            <span>
              {filtered.length
                ? start + 1 + "–" + Math.min(start + capacity, filtered.length)
                : 0}{" "}
              / {filtered.length}개
            </span>
            {pages > 1 && (
              <RecordPager page={current} pages={pages} go={setPage} />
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
        onChange={(e) => {
          e.currentTarget.dataset.edited = "true";
        }}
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
  const [tab, setTab] = useViewState<"targets" | "settings">(
    "project:tab:" + p.projectId,
    "targets",
  );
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
        <Selection />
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
                onChange={(e) => {
                  e.currentTarget.dataset.edited = "true";
                }}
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
  const [saving, setSaving] = useState(false);
  const savingLock = useRef(false);
  const save = async (n: number, enable: boolean) => {
    if (savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    try {
      if (await act("endpoints/" + e.id, { minutes: n, enable }, "PUT")) {
        setDraft(n || minutes);
        setOpen(false);
      }
    } finally {
      savingLock.current = false;
      setSaving(false);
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
        <Dot text={state(d, s, e)} />
      </div>
      <code>
        {s.project.origin}
        {e.path}
      </code>
      {r?.failure && (
        <p className="opError" data-waived={handsOff(d, s, e)}>
          {faultText(d, s, e) ??
            (r.failure === "HTTP_ERROR" && r.status ? r.status + " · " : "") +
              (errors[r.failure] || r.failure)}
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
              aria-busy={saving}
              aria-disabled={saving}
              disabled={held || open}
              onClick={() => save(enabled ? 0 : minutes, !enabled)}
            >
              자동 관측
              <span />
            </button>
            <span role="status" className="visuallyHidden">
              {saving ? "자동 관측 설정 저장 중" : ""}
            </span>
            <select
              aria-label="자동 주기"
              disabled={saving || held || open || (!enabled && e.minutes > 0)}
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
                <button
                  className="primary"
                  disabled={saving}
                  onClick={() => save(draft, true)}
                >
                  {saving ? "저장 중…" : "주기 저장"}
                </button>
                <button disabled={saving} onClick={() => setDraft(e.minutes)}>
                  취소
                </button>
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
      return false;
    }
    if (current !== latestLoad.current) return false;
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
    return true;
  }
  const confirming =
    d?.services.some((s) =>
      s.endpoints.some((e) => e.latencyCheckPending || e.failureCheckPending),
    ) ?? false;
  useEffect(() => {
    load();
  }, [page]);
  useEffect(() => {
    const interval = setInterval(
      () => {
        if (!document.hidden && page !== "register") load();
      },
      confirming ? 5000 : 30000,
    );
    return () => clearInterval(interval);
  }, [page, confirming]);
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
  const isMonitor = page === "overview" || page === "observations";
  const actionError = error && <div role="alert">{error}</div>;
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
            ? "pageFrame opsMain monitorPage historyPage"
            : page === "overview"
              ? "pageFrame opsMain monitorPage boardPage"
              : page === "services"
                ? "pageFrame opsMain managePage"
                : page === "service"
                  ? "pageFrame opsMain projectPage"
                  : "pageFrame opsMain"
        }
        aria-busy={busy}
      >
        {!d && isMonitor && (
          <PageHeader
            title="모니터"
            navigation={<StatusTabs history={page === "observations"} />}
          />
        )}
        {!isIndex && actionError}
        {(!d || (!isIndex && page !== "observations")) && loadAlert}
        {!d ? (
          !loadFailed && <Wait />
        ) : isIndex ? (
          <Index
            d={d}
            act={act}
            all={page === "services"}
            actionError={actionError}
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
          <History d={d} service={id} endpoint={other} loadAlert={loadAlert} />
        ) : (
          <Explorer
            loadFailed={loadFailed}
            reload={load}
            d={d}
            id={id}
            other={other}
          />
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
