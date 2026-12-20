import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { Entry, Endpoint } from "./Operations";
import { time } from "./model";
import "./overview.css";

export const categories = [
  { kind: "WEB", title: "웹 접근", goal: 500 },
  { kind: "HEALTH", title: "상태 API", goal: 1000 },
  { kind: "JSON", title: "공개 데이터", goal: 500 },
  { kind: "API_JSON", title: "JSON API", goal: 1000 },
];

type Check = { s: Entry; e: Endpoint; stale: boolean; summary: string };
const priority = {
  실패: 0,
  지연: 1,
  주의: 1,
  미확인: 2,
  정상: 3,
  일시중지: 4,
} as const;
const lamps = {
  실패: 1,
  지연: 2,
  주의: 2,
  미확인: 0,
  정상: 3,
  일시중지: 0,
} as const;
function evaluate(check: Check, goal: number) {
  const { s, e, stale } = check,
    run = e.latest;
  let status: keyof typeof priority;
  if (s.state === "PAUSED") status = "일시중지";
  else if (!run || stale) status = "미확인";
  else if (e.awaitingAutomatic || run.failure === "BODY_TOO_LARGE")
    status = "주의";
  else if (run.failure) status = "실패";
  else if (run.ms > goal) status = "지연";
  else status = "정상";
  const since = status === "실패" ? Date.parse(e.failureSince ?? run!.at) : 0;
  return { ...check, status, since } as const;
}
type Reading = ReturnType<typeof evaluate>;
function compare(a: Reading, b: Reading) {
  return (
    priority[a.status] - priority[b.status] ||
    b.since - a.since ||
    a.s.project.projectId - b.s.project.projectId ||
    a.e.id - b.e.id
  );
}
function sections(checks: Check[]) {
  return categories
    .map((category) => {
      const sorted = checks
        .filter(({ e }) => e.kind === category.kind)
        .map((check) => evaluate(check, category.goal))
        .sort(compare);
      // Retain the highest priority path per project within this category.
      const projects = new Map<number, Reading>();
      for (const item of sorted) {
        const id = item.s.project.projectId;
        if (!projects.has(id)) projects.set(id, item);
      }
      return { ...category, items: [...projects.values()] };
    })
    .filter((group) => group.items.length);
}
function metric({ e, status, stale }: Reading) {
  const run = e.latest;
  if (status === "일시중지") return status;
  if (!run || stale) return "미확인";
  if (e.awaitingAutomatic) return "재확인 대기";
  if (run.failure === "BODY_TOO_LARGE") return "부분 수신";
  if (status === "실패") {
    if (run.failure === "TIMEOUT") return "시간 초과";
    return run.status && run.status >= 400 ? "HTTP " + run.status : "실패";
  }
  return run.ms >= 1000 ? (
    <>
      {(run.ms / 1000).toFixed(1)} <small>s</small>
    </>
  ) : (
    <>
      {run.ms} <small>ms</small>
    </>
  );
}

function useBoardLayout() {
  const slot = useRef<HTMLDivElement>(null);
  const [layout, set] = useState({ cols: 6, rows: 1, height: 320 });
  useLayoutEffect(() => {
    const el = slot.current!;
    function measure() {
      const width = el.clientWidth;
      const strip = parseFloat(
        getComputedStyle(el).getPropertyValue("--strip"),
      );
      const height = el.clientHeight - 2 * strip - 3;
      const cols =
        width >= 954
          ? 6
          : width >= 775
            ? 5
            : width >= 590
              ? 4
              : width >= 408
                ? 3
                : 2;
      const rows = height >= (width < 590 ? 360 : 420) ? 2 : 1;
      set({ cols, rows, height });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  return { slot, ...layout };
}

function ReadingDialog({
  reading,
  loadAlert,
  close,
}: {
  reading: Reading;
  loadAlert: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    ref.current?.showModal();
  }, []);
  const { s, e, summary, status, stale } = reading;
  return (
    <dialog
      ref={ref}
      className="overviewDetail"
      onClose={close}
      aria-label={s.project.name}
    >
      <form method="dialog">
        <button aria-label="닫기">×</button>
      </form>
      <h2>{s.project.name}</h2>
      <p>
        {s.project.environment} ·{" "}
        {categories.find((c) => c.kind === e.kind)?.title}
      </p>
      <code>
        {s.project.origin}
        {e.path}
      </code>
      {loadAlert}
      <b aria-live="polite">
        {status}
        {stale && " · 오래된 관측"}
      </b>
      <p>{summary}</p>
      {e.latest && (
        <p>
          {time(e.latest.at)} · {e.latest.automatic ? "자동" : "수동"}
        </p>
      )}
      {status === "실패" && e.failureSince && (
        <p>실패 시작 {time(e.failureSince)}</p>
      )}
      <div className="opActions">
        <a className="button primary" href={"#service/" + s.id}>
          프로젝트 상세
        </a>
        {e.latest && (
          <a className="button" href={"#observation/" + e.latest.id}>
            관측 기록
          </a>
        )}
      </div>
    </dialog>
  );
}
export function Overview({
  checks,
  loadAlert,
  changes,
}: {
  checks: Check[];
  loadAlert: ReactNode;
  changes: ReactNode;
}) {
  const groups = sections(checks);
  const [choice, choose] = useState(
    () =>
      groups.slice().sort((a, b) => b.items[0].since - a.items[0].since)[0]
        .kind,
  );
  const active = groups.find((g) => g.kind === choice) ?? groups[0];
  const { items } = active;
  const { slot, cols, rows, height } = useBoardLayout();
  const size = rows * cols;
  const [offset, move] = useState(0);
  const [selectedId, select] = useState<number>();
  // A different endpoint may become the project representative on refresh.
  const selected = checks.find(({ e }) => e.id === selectedId);
  const pages = Math.ceil(items.length / size);
  const page = Math.min(pages - 1, Math.floor(offset / size));
  const start = page * size;
  const visible = items.slice(start, start + size);
  // Desktop tabs share a grid, even when only one project has this kind of check.
  const desktop = cols >= 5;
  const largestTab = desktop
    ? Math.max(...groups.map((group) => group.items.length))
    : items.length;
  const sizingRows = Math.min(rows, Math.ceil(largestTab / cols));
  const cell = Math.min(
    sizingRows === 1 ? 366 : 316,
    Math.floor(height / sizingRows),
  );
  const failures = items.filter((item) => item.status === "실패").length;
  const hiddenFailures =
    failures - visible.filter((item) => item.status === "실패").length;
  const lastCheck = items.reduce(
    (at, { e }) =>
      e.latest && (!at || Date.parse(e.latest.at) > Date.parse(at))
        ? e.latest.at
        : at,
    "",
  );
  const newest = items[0].since;
  // Return to the front on a new incident, never on a repeat of the same failure.
  const previous = useRef(newest);
  useLayoutEffect(() => {
    if (newest > previous.current) move(0);
    previous.current = newest;
  }, [newest]);
  return (
    <div className="overviewSlot" ref={slot}>
      <section className="trafficBoard">
        <div className="trafficNav">
          <div role="group" aria-label="관측 대상" className="trafficTabs">
            {groups.map((g) => {
              const alert = g !== active && g.items[0].status === "실패";
              return (
                <button
                  key={g.kind}
                  aria-pressed={g === active}
                  aria-label={
                    g.title +
                    " " +
                    g.items.length +
                    "개" +
                    (alert ? " · 실패 있음" : "")
                  }
                  className={alert ? "hasFailure" : undefined}
                  onClick={() => {
                    choose(g.kind);
                    move(0);
                  }}
                >
                  {g.title}
                  <span>{g.items.length}</span>
                </button>
              );
            })}
          </div>
          <span className="responseGoal">
            목표 {active.goal === 1000 ? "1 s" : "500 ms"}
          </span>
        </div>
        <div
          key={active.kind + "/" + page}
          className="trafficGrid"
          style={
            {
              "--columns": desktop ? cols : Math.min(items.length, cols),
              "--occupied": Math.min(visible.length, cols),
              "--cell": cell + "px",
            } as CSSProperties
          }
        >
          {visible.map((reading) => {
            const { s, e, status, summary } = reading;
            const level = lamps[status];
            const label = [
              s.project.name,
              s.project.environment,
              e.path,
              status,
              summary,
              e.latest && time(e.latest.at),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <button
                key={s.project.projectId}
                className="traffic"
                data-state={status}
                title={label}
                aria-label={label}
                aria-haspopup="dialog"
                onClick={() => select(e.id)}
              >
                <strong lang={/[가-힣]/.test(s.project.name) ? "ko" : "en"}>
                  {s.project.name}
                </strong>
                <span className="housing" aria-hidden="true">
                  {[3, 2, 1].map((n) => (
                    <span key={n} className={n <= level ? "on" : undefined} />
                  ))}
                </span>
                <span className="reading">{metric(reading)}</span>
              </button>
            );
          })}
        </div>
        <footer>
          <span className="boardRange">
            {start + 1}–{start + visible.length} / {items.length}개
          </span>
          {pages > 1 && (
            <nav className="pager" aria-label="프로젝트 페이지">
              <button
                aria-label="이전 페이지"
                disabled={!page}
                onClick={() => move((page - 1) * size)}
              >
                ‹
              </button>
              <b aria-live="polite">
                {page + 1}/{pages}
              </b>
              <button
                aria-label="다음 페이지"
                disabled={page + 1 === pages}
                onClick={() => move((page + 1) * size)}
              >
                ›
              </button>
            </nav>
          )}
          <div className="boardExtras">
            {hiddenFailures > 0 && (
              <button
                className="jumpFailure"
                onClick={() => move(page === 0 ? size : 0)}
              >
                다른 페이지 실패 {hiddenFailures}건 ↗
              </button>
            )}
            {lastCheck && (
              <time
                className="recentTime"
                dateTime={lastCheck}
                title={time(lastCheck) + " KST"}
              >
                최근 관측 {time(lastCheck).slice(6)}
              </time>
            )}
            {changes}
          </div>
        </footer>
      </section>
      {selected && (
        <ReadingDialog
          reading={evaluate(selected, active.goal)}
          loadAlert={loadAlert}
          close={() => select(undefined)}
        />
      )}
    </div>
  );
}
