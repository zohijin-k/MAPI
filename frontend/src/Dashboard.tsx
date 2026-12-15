import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Activity,
  Boxes,
  CircleCheck,
  Timer,
  CalendarDays,
  RotateCcw,
  SlidersHorizontal,
  GitCompareArrows,
  X,
} from "lucide-react";
import { request, type Run, type Stats, name } from "./model";
import { Add, Empty, Title, Wait, Pager } from "./shared";
import { Runs } from "./History";
import {
  analyze,
  dateKst,
  move,
  period,
  simulate,
  type Outcome,
  type summary,
} from "./analytics";
import { Trend } from "./Trend";

type Snapshot = { registered: number; runs: Run[] };
type Totals = ReturnType<typeof summary>;

// Execution IDs are append-only. Fetch ascending pages so fresh inserts cannot
// shift earlier pages. Drop the response tree as each page is processed.
function useSnapshot() {
  const [data, setData] = useState<Snapshot>();
  const [error, fail] = useState("");
  const [progress, update] = useState("");
  useEffect(() => {
    let active = true;
    async function load() {
      const stats = await request<Stats>("dashboard");
      const runs: Run[] = [];
      for (let page = 0; active && runs.length < stats.calls; page++) {
        if (stats.calls > 100)
          update(runs.length + " / " + stats.calls + "건 조회 중");
        const batch = await request<Run[]>(
          "executions?sort=asc&size=100&page=" + page,
        );
        if (!batch.length)
          throw Error("이력이 변경되었습니다. 새로고침해 주세요.");
        for (const r of batch) {
          if (runs.length === stats.calls) break;
          r.observation.shape = null;
          runs.push(r);
        }
      }
      runs.sort(
        (a, b) =>
          Date.parse(b.requestedAt) - Date.parse(a.requestedAt) || b.id - a.id,
      );
      if (active) setData({ registered: stats.registered, runs });
    }
    load().catch((e) => {
      if (active) fail(e.message);
    });
    return () => {
      active = false;
    };
  }, []);
  return { data, error, progress };
}

function initial() {
  const today = dateKst(Date.now());
  return {
    api: 0,
    outcome: "all" as Outcome,
    range: "all",
    from: today,
    through: today,
    compare: false,
    restoreAll: false,
    simulation: false,
    goal: 300,
    count: 20,
    page: 0,
  };
}
type Filters = ReturnType<typeof initial>;

function Results({
  values,
  outcome,
  select,
}: {
  values: Totals;
  outcome: Outcome;
  select: (outcome: Outcome) => void;
}) {
  const rate = values.rate ?? 0;
  const options = [
    { id: "success", label: "성공", count: values.passed },
    { id: "failed", label: "실패", count: values.total - values.passed },
  ] as const;
  function toggle(id: Outcome) {
    select(outcome === id ? "all" : id);
  }
  return (
    <section className="outcomes">
      <header>
        <h2>호출 결과</h2>
        <small>선택 기간 · {values.total}건</small>
      </header>
      {!values.total ? (
        <Empty>집계할 호출이 없습니다.</Empty>
      ) : (
        <>
          <div className="donut">
            <svg
              viewBox="0 0 180 180"
              role="group"
              aria-label="성공 및 실패 건수 비율"
            >
              {options.map(
                ({ id, count, label }) =>
                  count > 0 && (
                    <circle
                      key={id}
                      cx="90"
                      cy="90"
                      r="72"
                      fill="none"
                      pathLength="100"
                      aria-label={label + " " + count + "건"}
                      stroke={id === "success" ? "#2766ec" : "#ef806a"}
                      strokeWidth={outcome === id ? 24 : 20}
                      opacity={outcome === "all" || outcome === id ? 1 : 0.25}
                      strokeDasharray={(100 * count) / values.total + " 100"}
                      transform={
                        "rotate(" +
                        (-90 + (id === "failed" ? rate * 3.6 : 0)) +
                        " 90 90)"
                      }
                      onClick={() => toggle(id)}
                    />
                  ),
              )}
              <text x="90" y="83" textAnchor="middle">
                성공률
              </text>
              <text x="90" y="112" className="percent" textAnchor="middle">
                {rate.toFixed(1)}%
              </text>
            </svg>
            <div className="legend">
              {options.map(({ id, label, count }) => (
                <button
                  key={id}
                  aria-pressed={outcome === id}
                  aria-label={label + "만 보기"}
                  onClick={() => toggle(id)}
                >
                  <i />
                  {label}
                  <b>{count}건</b>
                </button>
              ))}
            </div>
          </div>
          <div className="outcome-note">
            {outcome === "all" ? (
              "범례를 선택해 지표와 이력을 필터링하세요."
            ) : (
              <button onClick={() => select("all")}>
                {outcome === "success" ? "성공" : "실패"}만 표시 중 · 해제 <X />
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Metrics({
  registered,
  stats,
  prior,
  filtered,
}: {
  registered: number;
  stats: Totals;
  prior: Totals | null;
  filtered: boolean;
}) {
  const metrics = [
    {
      label: "등록 API",
      value: registered,
      unit: "개",
      Icon: Boxes,
      previous: undefined,
    },
    {
      label: filtered ? "선택 호출" : "전체 호출",
      value: stats.total,
      unit: "건",
      Icon: Activity,
      previous: prior?.total,
    },
    {
      label: "성공률",
      value: stats.rate,
      unit: "%",
      Icon: CircleCheck,
      previous: prior?.rate,
    },
    {
      label: "평균 응답 시간",
      value: stats.mean,
      unit: "ms",
      Icon: Timer,
      previous: prior?.mean,
    },
  ];
  return (
    <section className="metrics">
      {metrics.map(({ label, value, unit, Icon, previous }, i) => {
        const digits = i < 2 ? 0 : 1;
        const delta =
          value != null && previous != null
            ? +(value - previous).toFixed(digits)
            : null;
        return (
          <div key={label}>
            <span>
              <Icon />
              {label}
            </span>
            <strong>
              {value?.toFixed(digits) ?? "—"} <small>{unit}</small>
            </strong>
            {prior && (
              <div className="metric-change">
                {i === 0 ? (
                  "현재 활성 상태"
                ) : previous == null ? (
                  "이전 기록 없음"
                ) : (
                  <>
                    이전 {previous.toFixed(digits)}
                    {unit}{" "}
                    {delta !== null && (
                      <b>
                        {delta > 0 ? "+" : ""}
                        {delta.toFixed(digits)}
                        {i === 2 ? "%p" : unit}
                      </b>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function Dashboard() {
  const { data, error, progress } = useSnapshot();
  if (!data)
    return progress && !error ? (
      <div role="status">{progress}</div>
    ) : (
      <Wait error={error} />
    );
  return <Analysis {...data} />;
}

function Analysis({ registered, runs }: Snapshot) {
  const [revision, resetTrend] = useState(0);
  const [filters, set] = useState<Filters>(() => ({
    ...initial(),
    ...history.state?.dashboard,
  }));
  function patch(changes: Partial<Filters>) {
    const next = { ...filters, page: 0, ...changes };
    set(next);
    history.replaceState({ ...history.state, dashboard: next }, "");
  }
  const {
    api,
    outcome,
    range,
    from,
    through,
    compare,
    simulation,
    goal,
    count,
    page,
  } = filters;
  const today = dateKst(Date.now());
  const first = runs.length
    ? dateKst(Date.parse(runs[runs.length - 1].requestedAt))
    : today;
  const begin =
    range === "custom"
      ? from
      : range === "all"
        ? first
        : move(today, 1 - Number(range));
  const last = range === "custom" ? through : today;
  const dates = useMemo(() => period(begin, last), [begin, last]);
  const apis = useMemo(() => {
    const names = new Map<number, string>();
    for (const r of runs) if (!names.has(r.apiId)) names.set(r.apiId, name(r));
    return Array.from(names);
  }, [runs]);
  const { current, stats, prior, distribution } = useMemo(
    () => analyze(runs, api, outcome, dates),
    [runs, api, outcome, dates],
  );
  const maxGoal = useMemo(
    () =>
      Math.max(
        1000,
        Math.ceil(
          runs.reduce((max, r) => Math.max(max, r.durationMs), 0) / 100,
        ) * 100,
      ),
    [runs],
  );
  const model = simulate(current, goal);
  const filtered = !!api || range !== "all" || outcome !== "all";
  const pageIndex = Math.min(page, Math.max(0, Math.ceil(stats.total / 6) - 1));
  return (
    <>
      <Title
        title="대시보드"
        sub="저장된 실행 이력으로 응답 시간과 성공률을 살펴보세요."
      >
        <Add />
      </Title>
      <div className="dashboard-controls">
        <div className="dashboard-range">
          <CalendarDays />
          <select
            aria-label="조회 기간"
            value={range}
            onChange={(e) => {
              const value = e.target.value;
              patch({
                range: value,
                from: begin,
                through: last,
                compare: compare && value !== "all",
                restoreAll: false,
              });
            }}
          >
            <option value="all">전체 기간</option>
            <option value="1">오늘</option>
            <option value="7">최근 7일</option>
            <option value="30">최근 30일</option>
            <option value="custom">직접 선택</option>
          </select>
        </div>
        <select
          aria-label="API 필터"
          value={api}
          onChange={(e) => patch({ api: +e.target.value })}
        >
          <option value={0}>전체 API</option>
          {apis.map(([id, label]) => (
            <option key={id} value={id}>
              {label} · #{id}
            </option>
          ))}
        </select>
        <button
          aria-pressed={compare}
          onClick={() =>
            patch({
              compare: !compare,
              range:
                compare && filters.restoreAll
                  ? "all"
                  : range === "all"
                    ? "7"
                    : range,
              restoreAll: range === "all",
            })
          }
        >
          <GitCompareArrows />
          기간 비교
        </button>
        <button
          aria-pressed={simulation}
          onClick={() => patch({ simulation: !simulation })}
        >
          <SlidersHorizontal />
          응답 목표
        </button>
        <button
          className="reset"
          onClick={() => {
            patch(initial());
            resetTrend((v) => v + 1);
          }}
        >
          <RotateCcw />
          초기화
        </button>
      </div>
      {(range === "custom" || compare || outcome !== "all") && (
        <div className="range-summary">
          {range === "custom" ? (
            <div className="custom-date">
              <input
                type="date"
                aria-label="시작일"
                value={from}
                max={through}
                min="1970-01-01"
                onChange={(e) => {
                  if (e.target.value && e.target.validity.valid)
                    patch({ from: e.target.value });
                }}
              />{" "}
              ~
              <input
                type="date"
                aria-label="종료일"
                value={through}
                min={from}
                max={today}
                onChange={(e) => {
                  if (e.target.value && e.target.validity.valid)
                    patch({ through: e.target.value });
                }}
              />{" "}
              KST
            </div>
          ) : (
            <span>
              {begin} ~ {last} KST
            </span>
          )}
          {compare && (
            <span>
              직전 동일 기간　{dates.previousLabel} · {prior.total}건
            </span>
          )}
          {outcome !== "all" && (
            <button
              aria-label="결과 필터 해제"
              onClick={() => patch({ outcome: "all" })}
            >
              {outcome === "success" ? "성공" : "실패"}만 보기 <X />
            </button>
          )}
        </div>
      )}
      <Metrics
        registered={registered}
        stats={stats}
        prior={compare ? prior : null}
        filtered={filtered}
      />
      {simulation && (
        <section className="what-if">
          <div>
            <h2>응답 목표 시뮬레이션</h2>
            <small>
              실패한 호출도 포함합니다. 실제 제한 시간은 바뀌지 않습니다.
            </small>
          </div>
          <label>
            목표 <b>{goal.toLocaleString()} ms</b>
            <input
              type="range"
              aria-label="목표 응답 시간"
              min={0}
              max={maxGoal}
              step={1}
              value={goal}
              onChange={(e) => set({ ...filters, goal: +e.target.value })}
              onBlur={() => patch({ goal, page })}
              onPointerUp={() => patch({ goal, page })}
            />
          </label>
          <div className="projection">
            <strong>{model.percent?.toFixed(1) ?? "—"}% 이내</strong>
            <span>
              목표 이내 {model.within}건 · 초과 {model.over}건
            </span>
          </div>
        </section>
      )}
      <div className="charts">
        <Trend
          key={[revision, api, outcome, begin, last, count].join("/")}
          rows={current}
          count={count}
          setCount={(n) => patch({ count: n, page })}
          goal={simulation ? goal : null}
        />
        <Results
          values={distribution}
          outcome={outcome}
          select={(outcome) => patch({ outcome })}
        />
      </div>
      <section>
        <header>
          <h2>최근 호출</h2>
          <a href="#history" className="link">
            전체 이력 <ArrowRight />
          </a>
        </header>
        {current.length ? (
          <Runs rows={current.slice(pageIndex * 6, pageIndex * 6 + 6)} />
        ) : (
          <Empty>
            {runs.length
              ? "해당 조건의 호출이 없습니다. 기간이나 필터를 변경하세요."
              : "등록한 API를 실행하면 이력이 표시됩니다."}
          </Empty>
        )}
        <Pager
          page={pageIndex}
          more={(pageIndex + 1) * 6 < stats.total}
          set={(n) => patch({ page: n })}
        />
      </section>
    </>
  );
}
