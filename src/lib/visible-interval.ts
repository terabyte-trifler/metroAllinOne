"use client";

/**
 * setInterval that skips ticks while the tab is hidden (no background polling) and
 * runs once immediately when the tab becomes visible again if a tick was missed.
 * Returns a disposer.
 */
export function setVisibleInterval(fn: () => void, ms: number): () => void {
  let lastRun = Date.now();
  const tick = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    lastRun = Date.now();
    fn();
  };
  const timer = setInterval(tick, ms);
  const onVisible = () => {
    if (!document.hidden && Date.now() - lastRun >= ms) tick();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
