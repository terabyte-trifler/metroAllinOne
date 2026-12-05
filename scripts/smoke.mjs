#!/usr/bin/env node

/**
 * Quick API smoke test against a running LastMile.Pune server (§3.3).
 * Usage: BASE_URL=http://localhost:3000 npm run smoke
 */

const base = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");

async function check(label, path, init) {
  const res = await fetch(`${base}${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${label} (${path}) failed with HTTP ${res.status}: ${JSON.stringify(body)}`);
  }
  console.log(`✔ ${label} (${path}) -> HTTP ${res.status}`);
  return body;
}

async function main() {
  console.log(`Running smoke checks against ${base}…`);

  const health = await check("Healthz", "/api/healthz");
  console.log("  models:", health.models, "firestoreReachable:", health.firestoreReachable);

  const places = await check("Gazetteer search (JM Road)", "/api/places?q=JM%20Road");
  if (!Array.isArray(places.results) || places.results.length === 0) {
    throw new Error("Expected JM Road hit from /api/places");
  }

  const route = await check("Road route (Wipro Circle -> Wakad)", "/api/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      points: [
        { lat: 18.59239, lng: 73.73736 },
        { lat: 18.5962, lng: 73.7637 },
      ],
    }),
  });
  console.log(`  road route: ${route.km} km (onRoads=${route.onRoads})`);

  const plan = await check("Journey plan (Hinjawadi -> Vanaz)", "/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      from: { lat: 18.59239, lng: 73.73736, name: "Shivaji Chowk Hinjawadi" },
      to: { lat: 18.50719, lng: 73.80519, name: "Vanaz" },
    }),
  });
  console.log(`  itineraries returned: ${plan.itineraries?.length || 0}`);

  console.log("All public API smoke checks passed!");
}

main().catch((err) => {
  console.error("Smoke check failed:", err.message);
  process.exit(1);
});
