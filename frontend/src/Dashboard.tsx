import { useState } from "react";
import { ArrowRight, Activity, Boxes, CircleCheck, Timer } from "lucide-react";
import { useData, type Run, type Stats, name } from "./model";
import { Add, Empty, Title, Wait } from "./shared";
import { Runs } from "./History";

function Plot({ runs }: { runs: Run[] }) {
  const [count, setCount] = useState(20);
  const items = runs.slice(0, count).reverse();
  const ceiling = Math.max(
    20,
    Math.ceil(Math.max(...items.map((r) => r.durationMs)) / 20) * 20,
  );
  const points = items.map((r, i) => ({
    r,
    x: 52 + (i * 570) / Math.max(items.length - 1, 1),
    y: 165 - (145 * r.durationMs) / ceiling,
  }));
  return (
    <section>
      <header>
        <h2>응답 시간 추이</h2>
        <select
          value={count}
          aria-label="최근 호출 범위"
          onChange={(e) => setCount(+e.target.value)}
        >
          {[10, 20, 50].map((x) => (
            <option key={x} value={x}>
              최근 {x}건
            </option>
          ))}
        </select>
      </header>
      {!items.length ? (
        <Empty>첫 실행 후 그래프가 표시됩니다.</Empty>
      ) : (
        <svg
          className="chart"
          viewBox="0 0 655 205"
          role="img"
          aria-label="실행 번호별 응답 시간, 단위 밀리초"
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <line
                x1="52"
                x2="622"
                y1={20 + i * 36.25}
                y2={20 + i * 36.25}
                stroke="var(--line)"
                strokeDasharray="4 4"
              />
              <text x="40" y={24 + i * 36.25} textAnchor="end">
                {(ceiling * (4 - i)) / 4}
              </text>
            </g>
          ))}
          <text x="14" y="10">
            ms
          </text>
          <polygon
            points={
              "52,165 " +
              points.map((p) => p.x + "," + p.y).join(" ") +
              " " +
              points.at(-1)?.x +
              ",165"
            }
            fill="var(--line)"
            fillOpacity="0.45"
          />
          <polyline
            points={points.map((p) => p.x + "," + p.y).join(" ")}
            fill="none"
            stroke="var(--violet)"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          {points.map(({ r, x, y }, i) => (
            <a href={"#result/" + r.id} key={r.id}>
              <title>
                {"#" + r.id + " " + name(r) + " · " + r.durationMs + " ms"}
              </title>
              <circle
                cx={x}
                cy={y}
                r="4"
                fill={r.success ? "var(--violet)" : "var(--error)"}
                stroke="var(--card)"
                strokeWidth="1.4"
              />
              {i % Math.ceil(items.length / 7) === 0 && (
                <text x={x} y="190" textAnchor="middle">
                  #{r.id}
                </text>
              )}
            </a>
          ))}
        </svg>
      )}
    </section>
  );
}
export function Dashboard() {
  const stats = useData<Stats>("dashboard"),
    runs = useData<Run[]>("executions?size=50");
  if (!stats.data || !runs.data)
    return <Wait error={stats.error || runs.error} />;
  const { registered, calls, succeeded, averageMs } = stats.data;
  const rate = calls ? (succeeded / calls) * 100 : 0;
  const metrics = [
    { label: "등록 API", value: registered, unit: "개", Icon: Boxes },
    { label: "전체 호출", value: calls, unit: "건", Icon: Activity },
    {
      label: "성공률",
      value: calls ? rate.toFixed(1) : "—",
      unit: "%",
      Icon: CircleCheck,
    },
    {
      label: "평균 응답 시간",
      value: averageMs?.toFixed(1) ?? "—",
      unit: "ms",
      Icon: Timer,
    },
  ];
  return (
    <>
      <Title
        title="대시보드"
        sub="등록한 API와 전체 호출 결과를 한눈에 확인하세요."
      >
        <Add />
      </Title>
      <section className="metrics">
        {metrics.map(({ label, value, unit, Icon }) => (
          <div key={label}>
            <span>
              <Icon />
              {label}
            </span>
            <strong>
              {value} <small>{unit}</small>
            </strong>
          </div>
        ))}
      </section>
      <div className="charts">
        <Plot runs={runs.data} />
        <section>
          <header>
            <h2>호출 결과</h2>
            <small>전체 기간</small>
          </header>
          {calls ? (
            <div className="donut">
              <svg
                viewBox="0 0 180 180"
                aria-label="성공 및 실패 건수 비율"
                role="img"
              >
                <circle
                  cx="90"
                  cy="90"
                  r="72"
                  stroke="var(--error)"
                  strokeWidth="21"
                  fill="none"
                />
                <circle
                  cx="90"
                  cy="90"
                  r="72"
                  stroke="var(--muted)"
                  strokeWidth="21"
                  fill="none"
                  pathLength="100"
                  strokeDasharray={rate + " 100"}
                  transform="rotate(-90 90 90)"
                />
                <text x="90" y="83" textAnchor="middle">
                  성공률
                </text>
                <text x="90" y="112" className="percent" textAnchor="middle">
                  {rate.toFixed(1)}%
                </text>
              </svg>
              <div>
                <p>
                  <i />
                  성공 <b>{succeeded}건</b>
                </p>
                <p>
                  <i />
                  실패 <b>{calls - succeeded}건</b>
                </p>
              </div>
            </div>
          ) : (
            <Empty>아직 집계할 호출이 없습니다.</Empty>
          )}
        </section>
      </div>
      <section>
        <header>
          <h2>최근 호출</h2>
          <a href="#history" className="link">
            전체 보기 <ArrowRight />
          </a>
        </header>
        <Runs rows={runs.data.slice(0, 6)} />
      </section>
    </>
  );
}
