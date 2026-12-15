import { useRef, useState, useLayoutEffect } from "react";
import { type Run, name, time } from "./model";
import { Empty } from "./shared";

export function Trend({
  rows,
  goal,
  count,
  setCount,
}: {
  rows: Run[];
  goal: number | null;
  count: number;
  setCount: (n: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [height, setHeight] = useState(196);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [hover, focus] = useState<number | null>(null);
  const [drag, grab] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(120, Math.floor(entry.contentRect.width)));
      setHeight(Math.max(55, Math.floor(entry.contentRect.height)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const series = rows.slice(0, count).reverse();
  const [start, end] = zoom ?? [0, series.length - 1];
  const items = series.slice(start, end + 1);
  const peak = Math.max(20, ...items.map((r) => r.durationMs));
  const step = 10 ** Math.floor(Math.log10(peak / 4));
  const ceiling = Math.ceil(peak / 4 / step) * 4 * step;
  const left = width < 380 ? 45 : 55,
    right = width - 27,
    top = 13,
    bottom = height - 23;
  const x = (i: number) =>
    items.length === 1
      ? (left + right) / 2
      : left + (i * (right - left)) / (items.length - 1);
  const y = (v: number) => bottom - (v * (bottom - top)) / ceiling;
  const points = items.map((r, i) => x(i) + "," + y(r.durationMs)).join(" ");
  function index(svg: SVGSVGElement, clientX: number) {
    const coordinate = clientX - svg.getBoundingClientRect().left;
    return Math.max(
      0,
      Math.min(
        items.length - 1,
        Math.round(((coordinate - left) / (right - left)) * (items.length - 1)),
      ),
    );
  }
  function change(range: [number, number] | null) {
    setZoom(range);
    focus(null);
    grab(null);
  }
  const point = hover === null ? null : items[hover];
  const tick = Math.max(
    1,
    Math.ceil(items.length / Math.max(2, Math.floor((right - left) / 65))),
  );
  return (
    <section className="trend">
      <header>
        <h2>
          응답 시간 추이 <small>ms</small>
        </h2>
        <div className="chart-tools">
          <select
            aria-label="최근 호출 범위"
            value={count}
            onChange={(e) => {
              change(null);
              setCount(+e.target.value);
            }}
          >
            {[10, 20, 50].map((n) => (
              <option key={n} value={n}>
                최근 {n}건
              </option>
            ))}
          </select>
          <button
            aria-label="최근 구간 확대"
            title="최근 구간 확대"
            disabled={items.length < 3}
            onClick={() => change([start + Math.floor(items.length / 2), end])}
          >
            확대
          </button>
          <button
            aria-label="구간 확대 해제"
            title="전체 구간 복원"
            disabled={!zoom}
            onClick={() => change(null)}
          >
            복원
          </button>
        </div>
      </header>
      <div className="trend-body" ref={container}>
        {!items.length ? (
          <Empty>선택 조건에 맞는 호출이 없습니다.</Empty>
        ) : (
          <svg
            width={width}
            height={height}
            className="trend-plot"
            tabIndex={0}
            role="group"
            aria-label="요청 시간순 응답 시간. 방향키로 이동하고 Enter로 상세 보기, Escape로 확대 해제"
            onKeyDown={(e) => {
              if (e.key === "Escape") change(null);
              if (e.key === "Enter" && point)
                location.hash = "result/" + point.id;
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                const next =
                  hover === null
                    ? e.key === "ArrowLeft"
                      ? items.length - 1
                      : 0
                    : hover + (e.key === "ArrowLeft" ? -1 : 1);
                focus(Math.max(0, Math.min(items.length - 1, next)));
              }
            }}
            onPointerMove={(e) => focus(index(e.currentTarget, e.clientX))}
            onPointerLeave={(e) => {
              if (drag === null && e.pointerType !== "touch") focus(null);
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const i = index(e.currentTarget, e.clientX);
              grab(i);
              focus(i);
            }}
            onPointerCancel={() => {
              grab(null);
              focus(null);
            }}
            onPointerUp={(e) => {
              if (drag === null || !e.isPrimary) return;
              const i = index(e.currentTarget, e.clientX);
              grab(null);
              if (i !== drag)
                change([start + Math.min(i, drag), start + Math.max(i, drag)]);
              else if (
                Math.abs(
                  e.clientX -
                    e.currentTarget.getBoundingClientRect().left -
                    x(i),
                ) <= 14 &&
                Math.abs(
                  e.clientY -
                    e.currentTarget.getBoundingClientRect().top -
                    y(items[i].durationMs),
                ) <= 16
              )
                location.hash = "result/" + items[i].id;
            }}
          >
            <defs>
              <linearGradient id="latency" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--violet)" stopOpacity=".21" />
                <stop
                  offset="100%"
                  stopColor="var(--violet)"
                  stopOpacity=".02"
                />
              </linearGradient>
            </defs>

            {(height < 120 ? [0, 2, 4] : [0, 1, 2, 3, 4]).map((k) => {
              const value = (ceiling * k) / 4;
              return (
                <g key={k}>
                  <line
                    x1={left}
                    x2={right}
                    y1={y(value)}
                    y2={y(value)}
                    stroke="var(--line)"
                    strokeDasharray={k ? "3 4" : undefined}
                  />
                  <text x={left - 10} y={y(value) + 4} textAnchor="end">
                    {value}
                  </text>
                </g>
              );
            })}
            {items.length > 1 && (
              <polygon
                points={
                  left +
                  "," +
                  bottom +
                  " " +
                  points +
                  " " +
                  right +
                  "," +
                  bottom
                }
                fill="url(#latency)"
              />
            )}
            <polyline
              points={points}
              fill="none"
              stroke="var(--violet)"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            {goal !== null && goal <= ceiling && (
              <line
                x1={left}
                x2={right}
                y1={y(goal)}
                y2={y(goal)}
                stroke="var(--warning-text)"
                strokeWidth="1.5"
                strokeDasharray="6 4"
              />
            )}
            {items.map((r, i) => (
              <g key={r.id}>
                <circle
                  cx={x(i)}
                  cy={y(r.durationMs)}
                  r={hover === i ? 6 : 4}
                  fill={r.success ? "var(--violet)" : "var(--error)"}
                  stroke="white"
                  strokeWidth="1.5"
                />
                {i % tick === 0 && (
                  <text x={x(i)} y={height - 4} textAnchor="middle">
                    #{r.id}
                  </text>
                )}
              </g>
            ))}
            {drag !== null && hover !== null && (
              <rect
                x={x(Math.min(drag, hover))}
                y={top}
                width={Math.abs(x(drag) - x(hover))}
                height={bottom - top}
                fill="var(--violet)"
                opacity=".15"
              />
            )}
            {point && hover !== null && (
              <g
                pointerEvents="none"
                stroke="var(--muted)"
                strokeDasharray="4 3"
              >
                <line x1={x(hover)} x2={x(hover)} y1={top} y2={bottom} />
                <line
                  x1={left}
                  x2={right}
                  y1={y(point.durationMs)}
                  y2={y(point.durationMs)}
                />
              </g>
            )}
          </svg>
        )}
        {point && hover !== null && (
          <div
            className={
              "trend-readout " + (x(hover) > width / 2 ? "left" : "right")
            }
            aria-live="polite"
          >
            <b>
              #{point.id} · {name(point)}
            </b>
            <div>
              {point.externalStatus ?? "—"} {point.success ? "성공" : "실패"} ·{" "}
              {point.durationMs} ms
            </div>
            <small>{time(point.requestedAt)} KST</small>
          </div>
        )}
      </div>
      <div className="trend-foot">
        {zoom ? "차트 확대 중 · " + items.length + "건" : "드래그로 구간 확대"}{" "}
        <span>점을 눌러 응답 보기</span>
        {goal !== null && (
          <small className="goal-key">
            {goal > ceiling
              ? "목표가 차트 상한보다 높음"
              : "목표 " + goal + " ms"}
          </small>
        )}
      </div>
    </section>
  );
}
