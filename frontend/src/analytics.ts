import type { Run } from "./model";

// Calendar arithmetic uses UTC day numbers after shifting the instant to KST.
const day = 86_400_000;
const offset = 9 * 3_600_000;
export function dateKst(ms: number) {
  return new Date(ms + offset).toISOString().slice(0, 10);
}
function midnight(date: string) {
  return Date.parse(date + "T00:00:00+09:00");
}
export function move(date: string, days: number) {
  return dateKst(midnight(date) + days * day);
}
export function period(from: string, through: string) {
  const start = midnight(from);
  const end = midnight(through) + day;
  const previous = start - (end - start);
  return {
    start,
    end,
    previous,
    previousLabel: dateKst(previous) + " ~ " + dateKst(start - day),
  };
}
export function summary(rows: Run[]) {
  const total = rows.length;
  const passed = rows.filter((r) => r.success).length;
  return {
    total,
    passed,
    rate: total ? (100 * passed) / total : null,
    mean: total ? rows.reduce((sum, r) => sum + r.durationMs, 0) / total : null,
  };
}
export type Outcome = "all" | "success" | "failed";
export function analyze(
  runs: Run[],
  api: number,
  outcome: Outcome,
  dates: ReturnType<typeof period>,
) {
  const current: Run[] = [],
    previous: Run[] = [],
    available: Run[] = [];
  for (const r of runs) {
    if (api && r.apiId !== api) continue;
    const time = Date.parse(r.requestedAt);
    const matches = outcome === "all" || r.success === (outcome === "success");
    if (time >= dates.start && time < dates.end) {
      available.push(r);
      if (matches) current.push(r);
    } else if (matches && time >= dates.previous && time < dates.start) {
      previous.push(r);
    }
  }
  return {
    current,
    stats: summary(current),
    prior: summary(previous),
    distribution: summary(available),
  };
}
export function simulate(rows: Run[], target: number) {
  const over = rows.filter((r) => r.durationMs > target).length;
  return {
    over,
    within: rows.length - over,
    percent: rows.length ? (100 * (rows.length - over)) / rows.length : null,
  };
}
