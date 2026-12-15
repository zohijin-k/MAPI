import { type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Inbox,
  LoaderCircle,
  Plus,
} from "lucide-react";
import { type Run } from "./model";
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
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
export function Add() {
  return (
    <a className="button primary" href="#new">
      <Plus />
      API 등록
    </a>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <Inbox />
      {children}
    </div>
  );
}
export function Wait({ error }: { error?: string }) {
  return error ? (
    <div role="alert">{error}</div>
  ) : (
    <div className="empty" role="status">
      <LoaderCircle className="spin" />
      불러오는 중…
    </div>
  );
}
export function Status({ run }: { run: Run }) {
  return (
    <span className={"status " + (run.success ? "good" : "bad")}>
      <i />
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
        <ChevronLeft />
        이전
      </button>
      {page + 1} 페이지
      <button disabled={!more} onClick={() => set(page + 1)}>
        다음
        <ChevronRight />
      </button>
    </div>
  ) : null;
}
