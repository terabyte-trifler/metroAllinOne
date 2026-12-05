# LastMile.Pune (v2.0)

Smart last-mile mobility and station-safety platform for **Pune Metro** — built with **Next.js 15 (App Router)**, **Firebase (Firestore, Anonymous Auth, Storage)**, **MapLibre GL**, **OSM binary street graphs**, **PMPML GTFS**, and **Gemini AI**.

## Modules

- **Door-to-Door Journey Planner (`/`)**: Multi-modal time-dependent Dijkstra across street walks (`walk.bin`), 689 PMPML bus route directions, 46 open Pune Metro stations, and shared autos (`drive.bin`), with live PMPML GPS ETAs and corridor traffic speeds/alerts.
- **Shared Auto Pooling (`/pool`, `/pool/[requestId]`)**: Marathi, Hindi & English voice/text parsing, local OSM gazetteer pinning, deterministic road-distance matching (detour ≤ 1.30×, ≥ 15% rider savings, higher driver ₹/km), disjoint AI review waves, plate verification, fair stretch-weighted meter split, and Gemini TTS confirmations.
- **500 m Peer-to-Peer Parking (`/park/list`, `/park/find`, `/park/booking/[id]`)**: Map pin verification within 500 m, Google Maps short-link resolver, AI space assessment, live availability confidence (0–100), crowd reports, Gemini pick, hourly station demand chart, check-in photo proof, and simulated UPI checkout.
- **Driver Console (`/driver`)**: Guaranteed pools at the selected station + trilingual spoken rush alerts from nearby exit-gate counters within 3 km.
- **Station Control (`/control`)**: Operator passcode gate, status lamps & counters, live pooling map + `PoolExplainer`, decision log, "Ask the station" Q&A, auto-stand crowd analyzer, end-of-day report, and full demo tools (`Spawn 4 riders`, `Match tick`, `Load sample data`, `Reset`).
- **Platform Safety Console (`/safety`)**: Webcam / video / canvas simulator → Gemini vision → streak/dedupe/escalation rule engine → numbered incidents (`INC-YYYYMMDD-NNN`), response tasks, Q&A, and downloadable Markdown shift reports.
- **Exit-Gate Passenger Counter (`/gate`)**: Counts exiting commuters across fare gates, predicts 10-min auto demand, and dispatches trilingual rush alerts to nearby drivers.

## Quick Start (Local Development)

```bash
cp .env.example .env.local
# Fill NEXT_PUBLIC_FIREBASE_*, FIREBASE_SERVICE_ACCOUNT_JSON, GEMINI_API_KEY
# OPS_PASSCODE: leave empty for demo mode (operator screens open without a passcode)

npm install
npm test && npm run typecheck
npm run dev
# Open http://localhost:3000
```

### Offline Static Datasets (`public/data/`)

Pre-built static datasets are committed under `public/data/`. To rebuild them from upstream GTFS and OpenStreetMap Overpass:

```bash
npm run data:walk    # -> public/data/osm/{walk,drive}.bin
npm run data:places  # -> public/data/osm/places.json
npm run data:bus     # -> public/data/pmpml/*
```

### Demo mode (no operator passcode)

With `OPS_PASSCODE` unset, Station Control, Platform Safety and the Exit-Gate counter open for anyone, including **Reset**. That is intended for demos. To lock them again, set `OPS_PASSCODE` (e.g. `--set-secrets OPS_PASSCODE=ops-passcode:latest`) and the passcode form comes back.

### Continuous deployment (GitHub → Cloud Run)

`.github/workflows/deploy.yml` runs typecheck + tests on every push to `main`, then deploys to Cloud Run when the repository variable `DEPLOY_ENABLED` is `true`. Auth is keyless (Workload Identity Federation, limited to this repo's `main`).

```bash
gh variable set DEPLOY_ENABLED --body true   # turn auto-deploy on
gh variable set DEPLOY_ENABLED --body false  # pause it
```

### Cloud Run Deployment (`asia-south1`)

```bash
firebase deploy --only firestore,storage

gcloud run deploy lastmile-pune --source . --region asia-south1 \
  --allow-unauthenticated --min-instances 1 --max-instances 3 --memory 1Gi \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest \
  --set-env-vars "GEMINI_MODEL=gemini-flash-lite-latest,GEMINI_FALLBACK_MODELS=gemini-3.5-flash-lite,gemini-flash-latest,GEMINI_TTS_MODEL=gemini-3.8-flash-tts,FIREBASE_STORAGE_BUCKET=<project-id>.firebasestorage.app"
```

## Data Sources & Licences

- **Streets, footpaths, roads & places**: Map data © OpenStreetMap contributors (ODbL).
- **Bus network & timetable**: Bus data: PMPML GTFS via `croyla/pmpml-gtfs` (MIT-0), published by BLRTransit.
- **Live buses & traffic**: Live positions: Apli PMPML via BLRTransit, re-published by `reclaim.city`. Traffic: PMPML bus GPS speeds and Pune City Traffic Police alerts, via `reclaim.city`.
- **Base map tiles**: OpenFreeMap Positron (default), or Google Map Tiles API when `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is configured.
