import { flushSync } from "react-dom";

// Only theme changes use a whole-page snapshot. Tab selection must stay live.
export function switchTheme(update: () => void) {
  if (
    !document.startViewTransition ||
    document.hidden ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    update();
    return;
  }
  const transition = document.startViewTransition(() => flushSync(update));
  transition.ready.catch((error) => {
    if (error.name !== "AbortError") throw error;
  });
}
