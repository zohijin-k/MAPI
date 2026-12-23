import { useLayoutEffect, useRef } from "react";

type Bounds = { x: number; width: number };
function bounds(element: Element, group: HTMLElement): Bounds {
  const box = element.getBoundingClientRect();
  return {
    x:
      box.left -
      group.getBoundingClientRect().left +
      group.scrollLeft -
      group.clientLeft,
    width: box.width,
  };
}

// Page headers remount as a route loads. Hand off the moving underline to
// its replacement, including when a second click interrupts the first one.
const headers = new WeakMap<
  Element,
  Bounds & { label: string; until: number }
>();

export function Selection({ capsule = false }: { capsule?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const destination = useRef<Bounds | null>(null);
  useLayoutEffect(() => {
    const marker = ref.current!;
    const group = marker.parentElement!;
    const target = group.querySelector<HTMLElement>(
      ':scope > [aria-current], :scope > [aria-pressed="true"]',
    );
    if (!target) return;
    const shell = group.matches(".statusTabs") && group.closest(".shell");
    const label = group.getAttribute("aria-label") ?? "";
    const last = shell && headers.get(shell);
    const previous =
      last && last.label === label && last.until > performance.now()
        ? last
        : null;
    const noMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => marker.getAnimations().forEach((a) => a.cancel());

    function align(animate: boolean) {
      const box = bounds(target!, group);
      const inset = capsule ? 0 : Math.max(0, (box.width - 48) / 2);
      const x = box.x + inset;
      const width = box.width - inset * 2;
      const end = { transform: `translateX(${x}px)`, width: width + "px" };
      // CSSOM serialization rounds fractional pixels in Chromium. A resize
      // notification for the same target must not cancel an ongoing slide.
      if (destination.current?.x === x && destination.current.width === width)
        return;
      destination.current = { x, width };
      const from = previous && animate ? previous : bounds(marker, group);
      stop();
      Object.assign(marker.style, end);
      if (
        !animate ||
        noMotion.matches ||
        !from.width ||
        Math.abs(from.x - x) < 0.5
      )
        return;
      const start = {
        transform: `translateX(${from.x}px)`,
        width: from.width + "px",
      };
      if (!capsule) {
        marker.animate([start, end], { duration: 180, easing: "ease-out" });
        return;
      }
      // Stretch the leading edge, then catch up with the trailing edge.
      const distance = x - from.x;
      const stretch = Math.min(Math.abs(distance) * 0.42, 54);
      const mid = from.x + distance * 0.54 - stretch / 2;
      const style = getComputedStyle(marker);
      const shine = style.getPropertyValue("--shine").trim() || style.boxShadow;
      marker.animate(
        [
          { ...start, easing: "cubic-bezier(.27,0,.52,.76)" },
          {
            offset: 0.42,
            transform: `translateX(${mid}px)`,
            width: (from.width + width) / 2 + stretch + "px",
            boxShadow: shine,
            easing: "cubic-bezier(.26,.7,.29,1)",
          },
          end,
        ],
        375,
      );
    }
    align(true);
    const resize = new ResizeObserver(() => align(false));
    resize.observe(group);
    group
      .querySelectorAll(":scope > a, :scope > button")
      .forEach((el) => resize.observe(el));
    noMotion.addEventListener("change", stop);
    return () => {
      if (shell)
        headers.set(shell, {
          ...bounds(marker, group),
          label,
          until: performance.now() + 250,
        });
      resize.disconnect();
      noMotion.removeEventListener("change", stop);
    };
  });
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={capsule ? "lens" : "viewLine"}
    />
  );
}
