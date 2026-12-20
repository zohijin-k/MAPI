import { useLayoutEffect, useRef, type ReactNode } from "react";
const icons: Record<string, string> = {
  Overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  Services: "M3 4h18v6H3z M3 14h18v6H3z M6 7h1M6 17h1",
  Test: "M4 5h16v14H4z M8 9l3 3-3 3M13 15h3",
  dark: "M20 14a8 8 0 0 1-10-10 8.5 8.5 0 1 0 10 10",
  light:
    "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  settings:
    "M10.5 2h3l.55 2.3 1.95.8 2-1.25 2.15 2.15-1.25 2 .8 1.95 2.3.55v3l-2.3.55-.8 1.95 1.25 2L18 20.15l-2-1.25-1.95.8L13.5 22h-3l-.55-2.3-1.95-.8-2 1.25L3.85 18l1.25-2-.8-1.95L2 13.5v-3l2.3-.55L5.1 8 3.85 6 6 3.85l2 1.25 1.95-.8Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z",
  add: "M12 5v14M5 12h14",
  arrow: "M9 6l6 6-6 6",
  back: "M15 6l-6 6 6 6",
  close: "M6 6l12 12M18 6 6 18",
  down: "M6 9l6 6 6-6",
  calendar:
    "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4M17 3v4M3 10h18",
  filter:
    "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  refresh: "M20 10a8 8 0 1 0-1 7 M20 4v6h-6",
};
export function Icon({ name }: { name: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={icons[name]} />
    </svg>
  );
}

export function RecordRow({
  id,
  pending,
  selectable = true,
  checked,
  locked,
  onToggle,
  href,
  current,
  open,
  children,
}: {
  id: number;
  pending: boolean;
  selectable?: boolean;
  checked: boolean;
  locked: boolean;
  onToggle: () => void;
  href: string;
  current: boolean;
  open: () => void;
  children: ReactNode;
}) {
  return (
    <div className="runRow" inert={pending}>
      {selectable && (
        <label>
          <input
            type="checkbox"
            aria-label={"실행 " + id + " 선택"}
            checked={checked}
            disabled={locked}
            onChange={onToggle}
          />
        </label>
      )}
      <a
        href={href}
        aria-current={current ? "true" : undefined}
        onClick={(ev) => {
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
          ev.preventDefault();
          open();
        }}
      >
        {children}
        <Icon name="arrow" />
      </a>
    </div>
  );
}
export function RecordPager({
  page,
  pages,
  go,
}: {
  page: number;
  pages: number;
  go: (n: number) => void;
}) {
  return (
    <div className="pager">
      <button
        aria-label="이전 페이지"
        disabled={page === 0}
        onClick={() => go(page - 1)}
      >
        <Icon name="back" />
      </button>
      <span aria-live="polite">
        {page + 1} / {pages}
      </span>
      <button
        aria-label="다음 페이지"
        disabled={page + 1 >= pages}
        onClick={() => go(page + 1)}
      >
        <Icon name="arrow" />
      </button>
    </div>
  );
}
export function RecordDrawer({
  label,
  dismiss,
  title,
  subtitle,
  status,
  ms,
  children,
}: {
  label: string;
  dismiss: () => void;
  title: string;
  subtitle: ReactNode;
  status: number | null;
  ms: number;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = panel.current!;
    const wide = window.matchMedia("(min-width: 1024px)");
    function display() {
      if (el.open) el.close();
      if (wide.matches) el.show();
      else el.showModal();
      el.focus({ preventScroll: true });
    }
    function escape(ev: KeyboardEvent) {
      if (
        wide.matches &&
        ev.key === "Escape" &&
        !document.querySelector(":popover-open")
      )
        dismiss();
    }
    display();
    wide.addEventListener("change", display);
    document.addEventListener("keydown", escape);
    return () => {
      el.close();
      wide.removeEventListener("change", display);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  return (
    <dialog
      className="recordPanel"
      aria-label={label}
      ref={panel}
      onCancel={dismiss}
    >
      <header>
        <div className="opSplit">
          <span>{label}</span>
          <button
            className="closeButton"
            aria-label={label + " 닫기"}
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </header>
      <div className="recordMetrics">
        <div>
          HTTP 상태
          <strong data-http={status ? Math.floor(status / 100) : 0}>
            {status === 200 ? "200 OK" : status || "응답 없음"}
          </strong>
        </div>
        <div>
          응답 시간<strong>{ms.toLocaleString()} ms</strong>
        </div>
      </div>
      {children}
    </dialog>
  );
}

export function Dialog({
  title,
  close,
  children,
  busy,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  return (
    <dialog
      className="apiDialog"
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          className="closeButton"
          disabled={busy}
          onClick={close}
          aria-label="닫기"
        >
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
