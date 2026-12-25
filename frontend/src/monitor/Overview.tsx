import { usePanelMotion } from "../usePanelMotion";
import { Selection } from "../Selection";
import { useViewState } from "../navigation";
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
import { agencyDown, handsOff } from "./outage";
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
function evaluate(
  d: Data,
  check: Check,
  category: (typeof categories)[number],
) {
  const { goal } = category;
  const { s, e, stale } = check,
    run = e.latest;
  let status: keyof typeof priority;
  const waived = handsOff(d, s, e);
  if (s.state === "PAUSED") status = "일시중지";
  else if (!run || run.runState === "UNKNOWN" || stale) status = "미확인";
  else if (
    e.awaitingAutomatic ||
    run.failure === "BODY_TOO_LARGE" ||
    (!run.failure && run.complete === false)
  )
    status = "주의";
  else if (run.failure) status = waived ? "주의" : "실패";
  else if (run.ms > goal) status = "지연";
  else status = "정상";
  const since = status === "실패" ? Date.parse(e.failureSince ?? run!.at) : 0;
  const agency = agencyDown(d, s, e);
  return { ...check, status, since, category, waived, agency } as const;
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
function sections(d: Data, checks: Check[]) {
  return categories
    .map((category) => {
      const sorted = checks
        .filter(({ e }) => e.kind === category.kind)
        .map((check) => evaluate(d, check, category))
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
function signals({ e, status, category: { goal }, waived, agency }: Reading) {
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
    else if (status === "지연")
      label = e.latencyCheckPending
        ? "자동 재확인 대기"
        : e.recheckedFromMs != null
          ? "지연 지속"
          : "응답 지연";
    else if (
      status === "정상" &&
      (e.recheckedFromMs != null || e.recheckedFromFailure)
    )
      label = "재확인 정상";
  }
  if (waived) {
    label = agency ? "기관 장애" : r.asleep ? "맥 절전" : "자동 재확인 대기";
    // Keep the measured values. Only the colour says who has to act.
    const calm = (lamp: Lamp): Lamp =>
      lamp.tone === "bad" ? { ...lamp, tone: "warn" } : lamp;
    return {
      http: calm(http),
      latency: calm(latency),
      body: calm(body),
      label,
    };
  }
  return { http, latency, body, label };
}
function duration(lamp: Lamp) {
  return /^\d+$/.test(lamp.value) ? lamp.value + " ms" : lamp.value;
}
function LampValue({
  lamp,
  label,
}: {
  lamp: Lamp;
  label: "HTTP" | "응답" | "본문";
}) {
  return (
    <>
      <b>{label}</b>
      <span
        data-tone={lamp.tone}
        data-unit={
          label === "응답" && /^\d+$/.test(lamp.value) ? " ms" : undefined
        }
      >
        {lamp.value}
      </span>
    </>
  );
}

function StatusCount({ items }: { items: Reading[] }) {
  const counts = new Map<Reading["status"], number>();
  for (const { status } of items)
    counts.set(status, (counts.get(status) ?? 0) + 1);
  return (
    <span className="statusCount" aria-label="현재 탭 상태 요약">
      {[...counts].map(([status, count]) => (
        <span data-state={status} key={status}>
          {status} <b>{count}</b>
        </span>
      ))}
    </span>
  );
}

// Keep a provider acronym with the family when it precedes a Korean product name.
function ProjectName({ name, compact }: { name: string; compact: boolean }) {
  const parts =
    !compact && /^(.+?) · (?:([A-Z]{2,8}) (?=[가-힣]))?(.+)$/.exec(name);
  return (
    <span className="projectLabel">
      <strong lang={/[가-힣]/.test(name) ? "ko" : "en"}>
        {parts ? (
          <>
            <span className="family">
              {parts[1]}
              {parts[2] ? " · " + parts[2] : ""}
            </span>
            {parts[3]}
          </>
        ) : (
          name
        )}
      </strong>
    </span>
  );
}

function useBoardLayout() {
  const slot = useRef<HTMLDivElement>(null);
  const [layout, set] = useState({
    cols: 4,
    scale: 1,
    rows: 1,
    height: 320,
    wide: false,
  });
  useLayoutEffect(() => {
    const el = slot.current!;
    const header = el.querySelector<HTMLElement>(".trafficNav")!;
    const footer = el.querySelector<HTMLElement>(".trafficBoard footer")!;
    function measure() {
      const width = el.clientWidth;
      // Two 8px gaps separate the grid from its controls.
      const height =
        el.clientHeight - header.offsetHeight - footer.offsetHeight - 16;
      // Fit complete labelled readings, including at larger text sizes.
      const scale = Math.max(
        1,
        parseFloat(getComputedStyle(document.documentElement).fontSize) / 16,
      );
      const cols =
        width / scale < 275
          ? 1
          : Math.max(2, Math.min(4, Math.floor(width / (195 * scale))));
      const rows = Math.max(
        1,
        Math.min(
          3,
          Math.floor((height + 8) / ((width < 650 ? 144 : 154) * scale + 8)),
        ),
      );
      set({ cols, rows, height, scale, wide: width >= 1090 * scale });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(header);
    observer.observe(footer);
    // A text-only zoom may leave the slot and its toolbar unchanged.
    const title = el.closest(".boardPage")?.querySelector("h1");
    if (title) observer.observe(title);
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
  const { s, e, summary, status, stale, waived } = reading;
  const failed = status === "실패" || waived;
  const kind = reading.category;
  const { http, latency, body } = signals(reading);
  const dismiss = usePanelMotion(ref, () => ref.current?.close(), e.id);
  return (
    <dialog
      ref={ref}
      className="overviewDetail readingDetail"
      onClose={close}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      aria-label={s.project.name}
    >
      <header className="readingHeader">
        <span className="miniSignal" aria-hidden="true">
          {[http, latency, body].map((lamp, i) => (
            <i key={i} data-tone={lamp.tone} />
          ))}
        </span>
        <div>
          <p>
            {s.project.environment} · {kind.title}
          </p>
          <h2>{s.project.name}</h2>
        </div>
        <button className="closeButton" aria-label="닫기" onClick={dismiss}>
          <Icon name="close" />
        </button>
      </header>
      <code>
        {s.project.origin}
        {e.path}
      </code>
      {loadAlert}
      <div className="readingState" aria-live="polite">
        <b data-state={status}>{status}</b>
        {stale && <span>오래된 관측</span>}
        {e.latest && (
          <time dateTime={e.latest.at}>
            {time(e.latest.at)} · {e.latest.automatic ? "자동" : "수동"}
          </time>
        )}
      </div>
      {loadAlert ? (
        <button onClick={reload}>다시 불러오기</button>
      ) : (
        <NextStep key={e.id} d={d} s={s} e={e} reload={reload} />
      )}
      {(stale || failed || loadAlert) && <p>{summary}</p>}
      <dl className="checkFacts">
        <div data-tone={http.tone}>
          <dt>HTTP 상태</dt>
          <dd>{http.value}</dd>
        </div>
        <div data-tone={latency.tone}>
          <dt>응답 시간</dt>
          <dd>
            <span>{duration(latency)}</span> · <span>목표 {kind.goal} ms</span>
          </dd>
        </div>
        <div data-tone={body.tone}>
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
      {failed && e.failureSince && <p>실패 시작 {time(e.failureSince)}</p>}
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
  const groups = sections(d, checks);
  const [choice, choose] = useViewState(
    "board:group",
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
  const { slot, cols: capacity, rows, height, scale, wide } = useBoardLayout();
  // Use a fifth column only when it avoids a second page.
  const cols =
    wide && items.length > capacity * rows && items.length <= 5 * rows
      ? 5
      : capacity;
  const size = rows * cols;
  const [offset, move] = useViewState("board:offset", 0);
  const [selectedId, select] = useState<number>();
  // A different endpoint may become the project representative on refresh.
  const selected = checks.find(({ e }) => e.id === selectedId);
  const pages = Math.ceil(items.length / size);
  const page = Math.min(pages - 1, Math.floor(offset / size));
  const start = page * size;
  const visible = items.slice(start, start + size);
  const selectedCategory = categories.find((c) => c.kind === selected?.e.kind);
  // Reserve the same column positions even when the final row is short.
  const sizingRows = Math.ceil(visible.length / cols);
  const cell = Math.max(
    84 * scale,
    Math.min(
      222 * scale,
      Math.floor((height - 8 * (sizingRows - 1)) / sizingRows),
    ),
  );
  const compact = cell < 178 * scale;
  const short = cell < 142 * scale;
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
  const [previous, rememberIncident] = useViewState("board:incident", newest);
  useLayoutEffect(() => {
    if (newest > previous) move(0);
    rememberIncident(newest);
  }, [newest, previous, move, rememberIncident]);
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
                    if (g === active) return;
                    choose(g.kind);
                    move(0);
                  }}
                >
                  {g.title}
                  <span>{g.items.length}</span>
                </button>
              );
            })}
            <Selection />
          </div>
          <SignalGuide category={active} />
        </div>
        <div
          key={active.kind + "/" + page}
          className="trafficGrid"
          data-compact={compact}
          data-short={short}
          style={
            {
              "--columns": cols,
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
                data-endpoint={e.id}
                data-state={status}
                title={label}
                aria-label={label}
                aria-haspopup="dialog"
                onClick={() => select(e.id)}
              >
                <ProjectName name={s.project.name} compact={compact} />
                <span className="reading">
                  {reason}
                  <small> · {s.project.environment}</small>
                </span>
                <span className="housing" aria-hidden="true">
                  <LampValue lamp={http} label="HTTP" />
                  <LampValue lamp={latency} label="응답" />
                  <LampValue lamp={body} label="본문" />
                </span>
              </button>
            );
          })}
        </div>
        <footer>
          <StatusCount items={items} />
          {pages > 1 && (
            <span className="boardRange">
              {start + 1}–{start + visible.length} / {items.length}개
            </span>
          )}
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
          reading={evaluate(d, selected, selectedCategory)}
          loadAlert={loadAlert}
          close={() => {
            select(undefined);
            const original = slot.current?.querySelector<HTMLElement>(
              `.traffic[data-endpoint="${selected.e.id}"]`,
            );
            (
              original ??
              slot.current?.querySelector<HTMLElement>(
                '.trafficTabs [aria-pressed="true"]',
              )
            )?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}
