import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { Data, Entry, Endpoint } from "./types";
import { time } from "../model";
import { Icon, RecordPager } from "../Records";
import "./overview.css";

import { categories } from "./guidance";
import { SignalGuide } from "./SignalGuide";
import { NextStep } from "./NextStep";

type Board = { d: Data; reload: () => void };
type Check = { s: Entry; e: Endpoint; stale: boolean; summary: string };
const priority = {
  실패: 0,
  지연: 1,
  주의: 1,
  미확인: 2,
  정상: 3,
  일시중지: 4,
} as const;
function evaluate(check: Check, category: (typeof categories)[number]) {
  const { goal } = category;
  const { s, e, stale } = check,
    run = e.latest;
  let status: keyof typeof priority;
  if (s.state === "PAUSED") status = "일시중지";
  else if (!run || stale) status = "미확인";
  else if (
    e.awaitingAutomatic ||
    run.failure === "BODY_TOO_LARGE" ||
    (!run.failure && run.complete === false)
  )
    status = "주의";
  else if (run.failure) status = "실패";
  else if (run.ms > goal) status = "지연";
  else status = "정상";
  const since = status === "실패" ? Date.parse(e.failureSince ?? run!.at) : 0;
  return { ...check, status, since, category } as const;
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
        .map((check) => evaluate(check, category))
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
type Lamp = {
  tone: "ok" | "warn" | "bad" | "off";
  value: string;
};
const off: Lamp = { tone: "off", value: "—" };

// Keep the HTTP response, elapsed time and body verdict independent.
// A fast error response is measurable, but its body was not validated.
function signals({ e, status, category: { goal } }: Reading) {
  const r = e.latest;
  if (!r || status === "일시중지" || status === "미확인")
    return { http: off, latency: off, body: off, label: status };

  const code = r.status;
  const success = code !== null && code >= 200 && code < 300;
  const timeout = r.failure === "TIMEOUT";
  const network = r.failure === "NETWORK_ERROR";
  const http: Lamp =
    code !== null
      ? { tone: success ? "ok" : "bad", value: String(code) }
      : network
        ? { tone: "bad", value: "오류" }
        : off;
  const latency: Lamp = timeout
    ? { tone: "bad", value: "초과" }
    : network || code === null
      ? off
      : { tone: r.ms > goal ? "warn" : "ok", value: String(r.ms) };
  let body: Lamp = off;
  let label: string = status;
  if (timeout) label = "시간 초과";
  else if (network) {
    if (success) body = { tone: "bad", value: "중단" };
    label = "연결 오류";
  } else if (!success) label = "HTTP 오류";
  else if (
    r.failure === "BODY_TOO_LARGE" ||
    (!r.failure && r.complete === false)
  ) {
    body = { tone: "warn", value: "부분" };
    label = "부분 수신";
  } else if (r.failure) {
    body = { tone: "bad", value: "오류" };
    label = r.failure === "UNHEALTHY" ? "상태 이상" : "본문 오류";
  } else {
    body = { tone: "ok", value: "정상" };
    if (e.awaitingAutomatic) label = "재확인 대기";
    else if (status === "지연") label = "응답 지연";
  }
  return { http, latency, body, label };
}
function duration(lamp: Lamp) {
  return /^\d+$/.test(lamp.value) ? lamp.value + " ms" : lamp.value;
}
function LampValue({ lamp }: { lamp: Lamp }) {
  return (
    <span
      data-tone={lamp.tone}
      className={
        lamp.value.length >= 5
          ? "longest"
          : lamp.value.length === 4
            ? "long"
            : undefined
      }
    >
      {lamp.value}
    </span>
  );
}

function useBoardLayout() {
  const slot = useRef<HTMLDivElement>(null);
  const [layout, set] = useState({ cols: 6, rows: 1, height: 320 });
  useLayoutEffect(() => {
    const el = slot.current!;
    const header = el.querySelector<HTMLElement>(".trafficNav")!;
    function measure() {
      const width = el.clientWidth;
      const strip = parseFloat(
        getComputedStyle(el).getPropertyValue("--strip"),
      );
      const height = el.clientHeight - header.offsetHeight - strip - 3;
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
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, []);
  return { slot, ...layout };
}

function ReadingDialog({
  reading,
  loadAlert,
  d,
  reload,
  close,
}: Board & {
  reading: Reading;
  loadAlert: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.focus({ preventScroll: true });
  }, []);
  const { s, e, summary, status, stale } = reading;
  const kind = reading.category;
  const { http, latency, body } = signals(reading);
  return (
    <dialog
      ref={ref}
      className="overviewDetail"
      onClose={close}
      aria-label={s.project.name}
    >
      <form method="dialog">
        <button className="closeButton" aria-label="닫기">
          <Icon name="close" />
        </button>
      </form>
      <h2>{s.project.name}</h2>
      <p>
        {s.project.environment} · {kind.title}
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
      {loadAlert ? (
        <button onClick={reload}>다시 불러오기</button>
      ) : (
        <NextStep key={e.id} d={d} s={s} e={e} reload={reload} />
      )}
      {(stale || status === "실패" || loadAlert) && <p>{summary}</p>}
      <dl className="checkFacts">
        <div>
          <dt>HTTP 상태</dt>
          <dd>{http.value}</dd>
        </div>
        <div>
          <dt>응답 시간</dt>
          <dd>
            {duration(latency)} · 목표 {kind.goal} ms
          </dd>
        </div>
        <div>
          <dt>응답 본문</dt>
          <dd>
            {body.tone === "ok"
              ? "검사 통과"
              : body.tone === "off"
                ? "검사 결과 없음"
                : body.value}
          </dd>
        </div>
      </dl>
      {e.latest && (
        <p>
          {time(e.latest.at)} · {e.latest.automatic ? "자동" : "수동"}
        </p>
      )}
      {status === "실패" && e.failureSince && (
        <p>실패 시작 {time(e.failureSince)}</p>
      )}
      <div className="opActions">
        <a className="button" href={"#service/" + s.id}>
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
  d,
  reload,
  changes,
}: Board & {
  checks: Check[];
  loadAlert: ReactNode;
  changes: ReactNode;
}) {
  const groups = sections(checks);
  const [choice, choose] = useState(
    () =>
      groups
        .slice()
        .sort(
          (a, b) =>
            priority[a.items[0].status] - priority[b.items[0].status] ||
            b.items[0].since - a.items[0].since,
        )[0].kind,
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
  const selectedCategory = categories.find((c) => c.kind === selected?.e.kind);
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
              const warn = g !== active && priority[g.items[0].status] === 1;
              return (
                <button
                  key={g.kind}
                  aria-pressed={g === active}
                  aria-label={
                    g.title +
                    " " +
                    g.items.length +
                    "개" +
                    (alert ? " · 실패 있음" : warn ? " · 주의 있음" : "")
                  }
                  className={
                    alert ? "hasFailure" : warn ? "hasWarning" : undefined
                  }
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
          <SignalGuide category={active} />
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
            const { s, e, status } = reading;
            const { http, latency, body, label: reason } = signals(reading);
            const label = [
              s.project.name,
              s.project.environment,
              e.path,
              status,
              "HTTP " + http.value,
              "응답 시간 " + duration(latency),
              "본문 " + body.value,
              reason !== status && reason,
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
                  <LampValue lamp={http} />
                  <LampValue lamp={latency} />
                  <LampValue lamp={body} />
                </span>
                <span className="reading">{reason}</span>
              </button>
            );
          })}
        </div>
        <footer>
          <span className="boardRange">
            {start + 1}–{start + visible.length} / {items.length}개
          </span>
          {pages > 1 && (
            <nav aria-label="프로젝트 페이지">
              <RecordPager
                page={page}
                pages={pages}
                go={(n) => move(n * size)}
              />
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
      {selected && selectedCategory && (
        <ReadingDialog
          d={d}
          reload={reload}
          reading={evaluate(selected, selectedCategory)}
          loadAlert={loadAlert}
          close={() => select(undefined)}
        />
      )}
    </div>
  );
}
