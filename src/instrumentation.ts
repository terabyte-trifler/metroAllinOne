/**
 * Next.js server start hook. Warms the in-memory caches in the background so the
 * first real requests don't pay for loading them: street graphs (~15 MB), the
 * ~18k-place gazetteer, the planner graph + walking transfers, and the live feeds.
 * One planJourney run builds all of them. Failures are logged and ignored.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.SKIP_WARMUP === "1") return;

  setTimeout(async () => {
    const t0 = Date.now();
    try {
      const [{ searchPlaces }, { planJourney }, { getDriveGraph }] = await Promise.all([
        import("./lib/places"),
        import("./lib/planner"),
        import("./lib/walk"),
      ]);
      searchPlaces("kothrud", 1);
      getDriveGraph();
      await planJourney({
        from: { lat: 18.59239, lng: 73.73736, name: "warmup" },
        to: { lat: 18.50719, lng: 73.80519, name: "warmup" },
        at: Math.floor(Date.now() / 1000),
      } as Parameters<typeof planJourney>[0]);
      console.log(`[warmup] caches ready in ${Date.now() - t0} ms`);
    } catch (err) {
      console.warn("[warmup] skipped:", err instanceof Error ? err.message : err);
    }
  }, 0);
}
