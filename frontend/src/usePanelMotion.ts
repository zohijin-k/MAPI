import { useLayoutEffect, useRef, type RefObject } from "react";

const reduce = "(prefers-reduced-motion: reduce)";

// Read the current button, not an old pointer coordinate. A timer can reorder
// services, or move the original endpoint off the page while details are open.
function origin(panel: HTMLDialogElement, endpoint?: number) {
  if (endpoint === undefined)
    return { transform: "translateX(36px)", opacity: 0 };
  const source = document.querySelector(
    `.traffic[data-endpoint="${endpoint}"] .housing`,
  );
  if (!source) return null;
  const a = source.getBoundingClientRect();
  if (!a.width || !a.height || a.bottom <= 0 || a.top >= innerHeight)
    return null;
  const b = panel.getBoundingClientRect();
  const dx = a.left + a.width / 2 - (b.left + b.width / 2);
  const dy = a.top + a.height / 2 - (b.top + b.height / 2);
  return { transform: `translate(${dx}px, ${dy}px) scale(.32)`, opacity: 0 };
}

// Native dialogs keep focus and Escape handling. Only the panel moves, and
// callbacks on a discarded panel cannot dismiss a newly selected record.
export function usePanelMotion(
  ref: RefObject<HTMLDialogElement | null>,
  dismiss: () => void,
  endpoint?: number,
) {
  const exit = useRef(dismiss);
  useLayoutEffect(() => {
    const el = ref.current!;
    const motion = matchMedia(reduce);
    let closing = false;
    let animation: Animation | undefined;
    const rest = { transform: "none", opacity: 1 };
    const from = origin(el, endpoint);
    if (from && !motion.matches && !document.hidden) {
      animation = el.animate([from, rest], {
        duration: 260,
        easing: "cubic-bezier(.2,.8,.22,1)",
      });
    }
    function close() {
      if (closing) return;
      closing = true;
      const style = getComputedStyle(el);
      const start = { transform: style.transform, opacity: style.opacity };
      animation?.cancel();
      const to = origin(el, endpoint);
      if (!to || motion.matches || document.hidden) return dismiss();
      el.dataset.closing = "true";
      animation = el.animate([start, to], {
        duration: 220,
        easing: "cubic-bezier(.4,0,.65,1)",
        fill: "forwards",
      });
      animation.onfinish = dismiss;
    }
    exit.current = close;
    function finish() {
      if (motion.matches || document.hidden) animation?.finish();
    }
    motion.addEventListener("change", finish);
    document.addEventListener("visibilitychange", finish);
    return () => {
      motion.removeEventListener("change", finish);
      document.removeEventListener("visibilitychange", finish);
      if (animation) {
        animation.onfinish = null;
        animation.cancel();
      }
    };
  }, [ref, endpoint]);
  return () => exit.current();
}
