import { useLayoutEffect, useState } from "react";

// This window only. Keep navigation inputs, never responses or credentials.
// Bound the cache even if a user opens hundreds of individual records.
const views = new Map<string, unknown>();
function remember(key: string, value: unknown) {
  views.delete(key);
  views.set(key, value);
  if (views.size > 96) views.delete(views.keys().next().value!);
}

export function useViewState<T>(key: string, initial: T | (() => T)) {
  const state = useState<T>(views.has(key) ? (views.get(key) as T) : initial);
  const [value] = state;
  useLayoutEffect(() => remember(key, value), [key, value]);
  return state;
}

export function useRouteScroll(route: string) {
  useLayoutEffect(() => {
    const key = "scroll:" + route;
    const saved = views.get(key) as { y: number; panel: number } | undefined;
    const main = document.querySelector("main")!;
    const panel = () => main.querySelector(".workspacePanel");
    const restore = () => {
      if (main.querySelector(".pagePending")) return;
      observer.disconnect();
      window.scrollTo(0, saved?.y ?? 0);
      const inner = panel();
      if (inner) inner.scrollTop = saved?.panel ?? 0;
    };
    const observer = new MutationObserver(restore);
    if (saved?.y || saved?.panel) {
      observer.observe(main, { childList: true, subtree: true });
      restore();
    } else window.scrollTo(0, 0);
    return () => observer.disconnect();
  }, [route]);
}

// Capture before React detaches the old main and the browser clamps scrollY.
export function saveRouteScroll(route: string) {
  remember("scroll:" + route, {
    y: window.scrollY,
    panel: document.querySelector(".workspacePanel")?.scrollTop ?? 0,
  });
}
