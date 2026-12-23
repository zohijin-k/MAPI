import { usePanelMotion } from "./usePanelMotion";
import { useLayoutEffect, useRef, type ReactNode } from "react";
const icons: Record<string, string> = {
  WEB: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18",
  HEALTH: "M2 12h5l3-8 4 16 3-8h5",
  JSON: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0",
  API_JSON:
    "M9 3C5 3 6 6 6 9q0 3-3 3 3 0 3 3c0 3-1 6 3 6M15 3c4 0 3 3 3 6q0 3 3 3-3 0-3 3c0 3 1 6-3 6",
  Overview:
    "M5 3h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM16 3h3q2 0 2 2v3q0 2-2 2h-3q-2 0-2-2V5q0-2 2-2ZM5 14h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2v-3q0-2 2-2ZM16 14h3q2 0 2 2v3q0 2-2 2h-3q-2 0-2-2v-3q0-2 2-2Z",
  Services:
    "M5 4h14q2 0 2 2v2q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM5 14h14q2 0 2 2v2q0 2-2 2H5q-2 0-2-2v-2q0-2 2-2ZM6 7h1M6 17h1",
  Test: "M6 4h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V7q0-3 3-3ZM7 9l3 3-3 3M13 15h4",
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
  report: "M3 19h18M5 15v-4m7 4V4m7 11V8",
  done: "M5 12l4 4L19 6",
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
  ms: number | null;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = panel.current!;
    const wide = window.matchMedia("(min-width: 1024px)");
    const opener = document.activeElement;
    function display() {
      // Switching between side panel and modal must not reset the reading position.
      const focused = document.activeElement;
      const top = el.scrollTop;
      if (el.open) el.close();
      if (wide.matches) el.show();
      else el.showModal();
      const target =
        focused instanceof HTMLElement && el.contains(focused) ? focused : el;
      target.focus({ preventScroll: true });
      el.scrollTop = top;
    }
    function escape(ev: KeyboardEvent) {
      if (
        wide.matches &&
        ev.key === "Escape" &&
        !document.querySelector(":popover-open")
      ) {
        ev.preventDefault();
        close();
      }
    }
    display();
    wide.addEventListener("change", display);
    document.addEventListener("keydown", escape);
    return () => {
      const returnFocus = el.contains(document.activeElement);
      el.close();
      if (returnFocus && opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
      wide.removeEventListener("change", display);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  const close = usePanelMotion(panel, dismiss);
  return (
    <dialog
      className="recordPanel"
      aria-label={label}
      ref={panel}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <div className="opSplit">
          <span>{label}</span>
          <button
            className="closeButton"
            aria-label={label + " 닫기"}
            onClick={close}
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
          <strong
            data-http={
              ms === null ? undefined : status ? Math.floor(status / 100) : 0
            }
          >
            {ms === null
              ? "미확인"
              : status === 200
                ? "200 OK"
                : status || "응답 없음"}
          </strong>
        </div>
        <div>
          응답 시간
          <strong>{ms === null ? "—" : ms.toLocaleString() + " ms"}</strong>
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
