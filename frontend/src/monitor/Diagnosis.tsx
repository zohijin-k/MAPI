import { useEffect, useRef, useState } from "react";
import { request } from "../model";
import { Dialog } from "../Records";
import { categories, checkPolicy, stale, verdict } from "./guidance";
import { misconfigured } from "./outage";
import { isSource } from "./SourceRecovery";
import { targets } from "./shared";
import type { Data, Entry, Endpoint } from "./types";

type Action = "diagnose" | "recheck-source";
type Item = {
  id: number;
  observation: number;
  name: string;
  label: string;
  action?: Action;
  verified?: boolean;
};

export function plan(d: Data, s: Entry, e: Endpoint): Item | undefined {
  const r = e.latest;
  const goal = categories.find((c) => c.kind === e.kind)?.goal;
  if (!goal || !r || s.state !== "ACTIVE") return;
  const item = (label: string, action?: Action) => ({
    id: e.id,
    observation: r.id,
    name: s.project.name + " · " + e.path,
    label,
    action,
  });
  if (r.runState === "UNKNOWN") return item("결과 미확인 · 재전송 보류");
  if (stale(e, s)) return;
  if (e.awaitingAutomatic) return item("자동 재확인 대기");
  const state = verdict(r, goal);
  if (state === "정상") return;
  // The scheduler owns delayed automatic reads, including deferral for budget.
  if (
    state === "지연" &&
    (r.automatic || e.latencyCheckPending || e.recheckedFromMs != null)
  )
    return;
  if (e.failureCheckPending || e.failureRecheckAt)
    return item("자동 재확인 대기");
  if (state === "부분") return item("부분 수신 · 응답 크기 확인 필요");
  if (misconfigured(d, s, e)) return item("점검기 설정 확인 필요");
  const policy = checkPolicy(d, s, e);
  if (policy.reason) return item(policy.reason);
  if (!policy.auto) return item("자동 관측 꺼짐");
  if (!e.due || Date.parse(e.due) <= Date.now()) return item("예약 점검 대기");
  if (state === "지연" && r.attempts > 1)
    return item("재시도 후 응답 · 다음 관측 대기");
  if (state === "지연") return item("응답 시간 다시 측정", "diagnose");
  if (r.failure === "UNHEALTHY" && isSource(d, s, e))
    return item("기관 정보 갱신 후 확인", "recheck-source");
  if (
    r.failure === "NETWORK_ERROR" ||
    r.failure === "TIMEOUT" ||
    (r.failure === "HTTP_ERROR" && [502, 503, 504].includes(r.status ?? 0))
  )
    return item("연결 다시 확인", "diagnose");
  return item(
    r.status === 429 ? "호출 제한 · 자동 점검 대기" : "원인 확인 필요",
  );
}

export async function execute(item: Item) {
  if (!item.action) throw new Error("점검 보류");
  const result = await request<number | { observation: number }>(
    "monitor/endpoints/" + item.id + "/" + item.action,
    "POST",
    { observation: item.observation },
  );
  return typeof result === "number" ? result : result.observation;
}

function verifiedResult(data: Data, row: Item): Item {
  const match = targets(data.services).find(({ e }) => e.id === row.id);
  const r = match?.e.latest;
  const goal = categories.find((c) => c.kind === match?.e.kind)?.goal;
  if (
    !goal ||
    !match ||
    !r ||
    r.id !== row.observation ||
    match.s.state !== "ACTIVE" ||
    stale(match.e, match.s)
  )
    return { ...row, label: "최신 기록 확인 필요" };
  const status = verdict(r, goal);
  if (status !== "정상")
    return {
      ...row,
      label: status === "지연" ? "지연 지속 · " + r.ms + " ms" : status,
    };
  if (
    match.e.awaitingAutomatic ||
    !r.complete ||
    r.status === null ||
    r.status < 200 ||
    r.status >= 300
  )
    return { ...row, label: "자동 재확인 대기" };
  return { ...row, verified: true, label: "정상 확인 · " + r.ms + " ms" };
}

export function Diagnosis({
  d,
  reload,
  entries,
}: {
  entries: ReturnType<typeof targets>;
  d: Data;
  reload: () => Promise<boolean>;
}) {
  const [rows, setRows] = useState<Item[]>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const active = useRef(true),
    lock = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const pending = entries.flatMap(({ s, e }) => plan(d, s, e) ?? []);
  if (!pending.length && !rows) return null;
  const total = rows?.filter((row) => row.action).length ?? 0;
  async function start() {
    if (lock.current || !rows) return;
    lock.current = true;
    setBusy(true);
    const results = [...rows];
    try {
      for (const [i, row] of rows.entries()) {
        if (!active.current) return;
        if (!row.action) continue;
        results[i] = { ...row, label: "확인 중…" };
        setRows([...results]);
        try {
          const observation = await execute(row);
          results[i] = { ...row, observation, label: "결과 검증 중…" };
        } catch (err) {
          results[i] = {
            ...row,
            action: undefined,
            label:
              err instanceof Error && /^(409|429)/.test(err.message)
                ? err.message
                : "결과 확인 필요 · 재전송 보류",
          };
        }
        setRows([...results]);
      }
      const snapshot = await request<Data>("monitor").catch(() => null);
      setRows(
        results.map((row) =>
          !row.action
            ? row
            : snapshot
              ? verifiedResult(snapshot, row)
              : { ...row, label: "결과 확인 필요" },
        ),
      );
      setDone(true);
      if (active.current) await reload();
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <>
      <button
        aria-haspopup="dialog"
        onClick={() => {
          setRows(pending);
          setDone(false);
        }}
      >
        모두 자동 점검
      </button>
      {rows && (
        <Dialog
          title="모두 자동 점검"
          busy={busy}
          close={() => setRows(undefined)}
        >
          <p role="status">
            {done
              ? "정상 확인 " +
                rows.filter((row) => row.verified).length +
                "개 · 대기 또는 확인 필요 " +
                rows.filter((row) => !row.verified).length +
                "개"
              : total
                ? "점검할 경로 " +
                  total +
                  "개 · 경로마다 한도를 1회 사용해요. 다음 예약은 유지돼요."
                : "지금 다시 보낼 요청이 없어요."}
          </p>
          <ul className="diagnosisRows">
            {rows.map((row) => (
              <li key={row.id}>
                <b>{row.name}</b>
                {busy ? (
                  <span>{row.label}</span>
                ) : (
                  <a className="link" href={"#observation/" + row.observation}>
                    {row.label}
                  </a>
                )}
              </li>
            ))}
          </ul>
          <footer>
            {!done && total > 0 ? (
              <button className="primary" disabled={busy} onClick={start}>
                {busy ? "점검 중…" : total + "개 점검 시작"}
              </button>
            ) : (
              <button disabled={busy} onClick={() => setRows(undefined)}>
                확인
              </button>
            )}
          </footer>
        </Dialog>
      )}
    </>
  );
}
