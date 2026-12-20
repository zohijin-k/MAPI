import { flushSync } from "react-dom";

// Keep the current frame while the next route's local requests settle.
// Never let a slow or failed request hold the screen indefinitely.
export function switchView(update: () => void) {
  if (!document.startViewTransition || document.hidden) {
    update();
    return;
  }
  const transition = document.startViewTransition(() => {
    flushSync(update);
    const main = document.querySelector("main");
    if (!main?.querySelector(".pagePending")) return;
    return new Promise<void>((resolve) => {
      function finish() {
        observer.disconnect();
        clearTimeout(limit);
        resolve();
      }
      const observer = new MutationObserver(() => {
        if (!main.querySelector(".pagePending")) finish();
      });
      observer.observe(main, { childList: true, subtree: true });
      const limit = setTimeout(finish, 160);
    });
  });
  // Starting another navigation cancels the snapshot, not the route update.
  transition.ready.catch((error) => {
    if (error.name !== "AbortError") throw error;
  });
}
