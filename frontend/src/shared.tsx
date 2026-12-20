import { type ReactNode, useLayoutEffect, useState } from "react";
import { type Run } from "./model";
export function PageHeader({
  title,
  navigation,
  sub,
  children,
}: {
  title: string;
  navigation?: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="opHead">
      <div>
        <h1 lang={/[가-힣]/.test(title) ? "ko" : "en"}>{title}</h1>
        {navigation}
        {sub && <p>{sub}</p>}
      </div>
      <div className="opActions">{children}</div>
    </header>
  );
}

export function Title({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: ReactNode;
}) {
  return (
    <div className="title">
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
export function Add() {
  return (
    <a className="button primary" href="#new">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 12h14M12 5v14" />
      </svg>
      API 등록
    </a>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Wait({ error }: { error?: string }) {
  return error ? (
    <div role="alert">{error}</div>
  ) : (
    <div className="empty pagePending" role="status">
      불러오는 중…
    </div>
  );
}
export function Status({ run }: { run: Run }) {
  return (
    <span className={"status " + (run.success ? "good" : "bad")}>
      {run.externalStatus ?? "—"} {run.success ? "성공" : "실패"}
    </span>
  );
}
export function Pager({
  page,
  more,
  set,
}: {
  page: number;
  more: boolean;
  set: (n: number) => void;
}) {
  return page || more ? (
    <div className="pager">
      <button disabled={!page} onClick={() => set(page - 1)}>
        이전
      </button>
      <span>{page + 1} 페이지</span>
      <button disabled={!more} onClick={() => set(page + 1)}>
        다음
      </button>
    </div>
  ) : null;
}

// A table gets the space left after its toolbar and filters. Keep the pager
// outside the measured slot so a resize never toggles the number of rows.
export function useCapacity(max = 20, fixedRows?: string, layoutKey?: string) {
  const [element, slot] = useState<HTMLDivElement | null>(null);
  const [count, setCount] = useState<number>();
  useLayoutEffect(() => {
    if (!element) return;
    function measure() {
      if (!element || !element.clientHeight) return;
      const css = getComputedStyle(element);
      const row = parseFloat(css.getPropertyValue("--row")) || 44;
      const heading = fixedRows
        ? parseFloat(css.getPropertyValue("--foot")) +
          Array.from(element.querySelectorAll<HTMLElement>(fixedRows)).reduce(
            (sum, row) => sum + row.offsetHeight,
            0,
          )
        : parseFloat(css.getPropertyValue("--heading")) || 0;
      setCount(
        Math.max(
          1,
          Math.min(max, Math.floor((element.clientHeight - heading - 2) / row)),
        ),
      );
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (fixedRows && element.firstElementChild)
      observer.observe(element.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, [max, element, fixedRows, layoutKey]);
  return [slot, count ?? 4, count !== undefined] as const;
}
