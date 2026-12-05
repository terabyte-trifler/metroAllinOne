# LastMile.Pune — Software Requirements Specification

**Version 2.0 · 5 December 2026 · Terabyte Trifler**
Supersedes v1.0 (2 December 2026). v1.0 described the hackathon plan; v2.0 describes the system as built, in enough detail to rebuild it from scratch.

---

## 0. How to use this document

This SRS is written so a coding agent (Gemini in Antigravity, or any other) can rebuild the whole app from it alone. Every number, threshold, schema, prompt, route and data file the app relies on is written down here.

**Hand it to the agent with this prompt:**

> Read `docs/SRS.md` completely before writing any code. Build LastMile.Pune exactly as specified: same stack (§3.1), same folder layout (§3.3), same constants (§6.1), same Firestore collections and rules (§8), same API routes (§9), same Gemini prompts and JSON schemas (§7). Follow the build order in §13 phase by phase, and run that phase's acceptance checks before moving on. Never put the Gemini key or the Firebase service account in client code. Pool matching, fare maths, parking ranking, safety rules and gate demand are deterministic code, never LLM output. Where this document gives a formula or a constant, use it verbatim.

**Conventions used below**
- **MUST / SHOULD / MAY** carry their RFC 2119 meaning.
- Times are epoch milliseconds in Firestore unless noted; the planner and the bus feed use epoch **seconds**. All user-facing times are IST (Asia/Kolkata, UTC+05:30).
- Distances are metres (`m`) or kilometres (`km`) as named. Money is Indian rupees (₹), rounded to ₹1.
- `Status: Built` marks a requirement that already works in the reference implementation (repo `terabyte-trifler/twest`).

---

## 1. Introduction

### 1.1 Purpose
LastMile.Pune is a smart last-mile mobility and station-safety platform for Pune Metro. It gets commuters from the metro to their door cheaply and safely, and gives station authorities live eyes on crowds and platform safety. This SRS is the single reference for scope, architecture, data, algorithms, AI calls, APIs, screens, deployment and testing.

### 1.2 Product in one paragraph
One Next.js web app, backed by Firebase and Gemini, serves seven kinds of user:
- **Commuters** plan door-to-door trips over PMPML buses, the metro, street-following walks and shared autos.
- **Riders** pool autos to or from a metro station: they say where they're going in Marathi, Hindi or English, and deterministic code books a pool only when every rider saves at least 15%, no detour exceeds 30% and the driver earns more per km.
- **Commuters who park** find parking within 500 m of the station, with live availability, a confidence score, crowd reports and a Gemini recommendation.
- **Residents** list their driveway or society slot.
- **Auto drivers** accept pools and get rush alerts when the gate counter predicts more riders than autos.
- **Station operators** run a control room with live pools, the decision log, "ask the station", crowd alarms and end-of-day reports.
- **Safety operators** run a platform-safety console (CCTV → Gemini vision → rule engine → numbered incidents, tasks and shift reports), plus an exit-gate passenger counter that alerts nearby auto drivers.

### 1.3 Scope

| Module | What it does | Status |
|---|---|---|
| Journey planner | Door-to-door: bus + metro + walk + auto pool; live buses; traffic; place search | Built |
| Live bus map | 46 open stations, 689 PMPML route directions, 7,011 stops, live bus positions and ETAs | Built |
| Pool | Voice/text trip parsing, road-distance matching, AI review, auto-booking, plate check, meter split, spoken confirmations | Built |
| Park | List a space (map pin within 500 m, photo assessment), search and rank, availability confidence, crowd reports, Gemini pick, demand chart, booking, check-in, mock UPI | Built |
| Driver console | Pool alerts, accept, rush alerts from the gate counter (3 languages, spoken) | Built |
| Station Control | Lamps, counters, live pooling map, decision log, ask-the-station, crowd photo, alarms, report, demo tools | Built |
| Platform safety | Camera/upload/demo frames → Gemini vision → rule engine → incidents, tasks, action log, Q&A, shift report | Built |
| Exit-gate counter | Counts people leaving, estimates auto demand, alerts drivers within 3 km | Built |
| Demo mode | Scripted 4-rider spawn, sample data for all 46 stations, simulated co-riders, sample parking, reset | Built |

**Out of scope:** real payments and payouts, driver KYC, real CCTV integration contracts, native mobile apps, push notifications (FCM), one-way street routing.

### 1.4 Definitions

| Term | Meaning |
|---|---|
| Pool | 2–3 riders sharing one auto from or to the same station, in the same direction |
| Direction | `from_station` (station → destinations) or `to_station` (pickups → station) |
| Detour ratio | Distance a rider actually rides in the pool ÷ their direct road distance |
| Win conditions | Detour ≤ 1.30, each rider saves ≥ 15%, driver ₹/km ≥ the longest rider's solo ₹/km |
| Decision log | Firestore `decisions`: every pool formed, rejected (with reason and numbers), booked, or alert |
| Matching tick | One run of `runMatching(stationId)`; every 30 s from open screens and on each new request |
| Walk graph / drive graph | Binary OSM street networks (`walk.bin`, `drive.bin`) used for real walking and road distances |
| Snap | Joining a point to the nearest street segment(s) of a graph |
| Availability confidence | 0–100 score saying how much to trust a parking space's "likely free" estimate |
| Incident | A confirmed platform hazard, numbered `INC-YYYYMMDD-NNN` |
| Driver alert | A `driverAlerts` row telling drivers near a station that riders will outnumber autos |
| Simulated | Any demo-made row; carries `isSimulated: true` and a "Simulated" badge in the UI |
| Operator | A signed-in user whose Firebase ID token has the custom claim `operator: true` |

### 1.5 References
See §4 for every external repository, website, API and dataset, with licences.

### 1.6 Changes from v1.0

| Area | v1.0 (plan) | v2.0 (built) |
|---|---|---|
| Distances | Haversine × 1.35 | Real road and walking distances on OSM graphs (§6.7); haversine × 1.35 only as a fallback |
| Stations | 6 demo stations | All 61 Pune Metro stations; 46 open ones offered (§8.4) |
| Home page | Station picker + two buttons | Full journey planner and live bus map (FR-J) |
| Gemini model | `gemini-flash-latest` only | Model fallback chain (§7.1); default `gemini-flash-lite-latest` first in production `.env` |
| Destination coordinates | Gemini's estimate | Pinned to the local OSM gazetteer (`resolveDestination`, §6.13) |
| Matching review | Top candidates | Disjoint review waves, 8 Gemini reviews per pass (§6.2) |
| Stale requests | — | Auto-expired 5 min after the wait window (§6.6) |
| Parking | Radius + price + walk | Map pin enforced within 500 m, availability confidence, crowd reports, Gemini pick, demand analytics (FR-K7–K12) |
| Maps | — | MapLibre GL; Google Map Tiles when a key is set, OpenFreeMap otherwise (§6.16) |
| New modules | — | Platform safety console (FR-F), exit-gate counter and driver alerts (FR-G), sample data (FR-D4–D6) |

---

## 2. Overall description

### 2.1 Product perspective
Pune Metro carries about 2 lakh riders a day, around 30% of whom depend on feeder transport, and stations were built with little parking. Existing shared-auto schemes run fixed routes from a few stations. LastMile.Pune forms pools on demand at any open station in either direction, adds peer-to-peer parking, plans whole journeys including PMPML buses, and gives Maha-Metro a live operations and safety view.

### 2.2 User classes

| User | Device | Goal | Screens |
|---|---|---|---|
| Commuter | Phone/desktop browser | Plan a door-to-door trip | `/` (planner + live bus map) |
| Rider | Phone | Cheap, safe shared auto to/from a station | `/pool`, `/pool/[requestId]` |
| Driver | Phone | Full, guaranteed trips; know where riders wait | `/driver` |
| Parking owner | Phone | Earn from an empty slot | `/park/list` |
| Commuter who parks | Phone | A spot within 500 m that probably has room | `/park/find`, `/park/booking/[id]` |
| Station operator | Laptop | See demand, act on alerts, understand decisions | `/control` |
| Safety operator | Laptop / control room | Spot platform hazards early, respond, report | `/safety`, `/gate` |

### 2.3 Operating environment
- Any modern browser; Chrome on Android is the primary phone target. Microphone and camera need HTTPS (or localhost).
- Server: Next.js 15 (Node runtime) as a standalone container on Google Cloud Run, `asia-south1` (Mumbai), min 1 instance. Local dev on `http://localhost:3000`.
- Data: Firebase project in the same Google Cloud project: Cloud Firestore (Native mode, `asia-south1`), Firebase Auth (anonymous), Cloud Storage for Firebase (needs the Blaze plan; photo features degrade to manual entry without it).
- AI: Gemini API through the server only.

### 2.4 Design constraints
1. One repo, one Next.js app, one Cloud Run service.
2. The Gemini key, operator passcode and Firebase service account never reach the browser. All Gemini calls run in route handlers. Only `NEXT_PUBLIC_FIREBASE_*` and `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` are public.
3. Clients never write to Firestore (`allow write: if false`). Every write goes through a route handler using the Admin SDK.
4. Matching, fares, parking ranking, availability, safety risk and gate demand run in deterministic, unit-tested TypeScript. Gemini only parses, reads images, reviews preferences, explains and writes prose.
5. Every Gemini call has a fallback, so the app keeps working when Gemini fails (§7.1).
6. Everything simulated is labelled "Simulated" in the UI and carries `isSimulated: true`.
7. Static datasets (bus GTFS extract, OSM graphs, gazetteer) are built offline by scripts and committed to `public/data/`, so runtime never depends on Overpass or GitHub.

### 2.5 Assumptions
- Fares use a configurable tariff: ₹30 base + ₹15/km, ₹15 per extra pooled rider (illustrative; replace with the Pune RTO tariff).
- Auto average speed 22 km/h, scaled by measured corridor traffic when available.
- Riders and drivers sign in anonymously; no identity checks.
- Owners tick "I have permission to rent this space".
- 15% of people leaving a station take an auto (`GATE_AUTO_SHARE`; tune per station).
- One Cloud Run instance holds the per-station in-memory state for the safety and gate engines.

---

## 3. System architecture

### 3.1 Technology stack and what each part does

| Layer | Technology (version) | Responsibility |
|---|---|---|
| Framework | Next.js 15.3 (App Router, Turbopack dev, `output: "standalone"`) | Pages and API route handlers in one app |
| UI | React 19, TypeScript 5.8 (strict), Tailwind CSS 3.4, lucide-react 0.487 | Screens, styling, icons |
| Maps | MapLibre GL 5.24.1 | Every map: planner, live buses, pool routes, parking pin picker |
| Base tiles | OpenFreeMap "positron" (default); Google Map Tiles API 2D roadmap when `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is set | Background map |
| Canvas | HTML `<canvas>` 2D | Platform and gate camera simulators |
| Auth | Firebase Auth 11.6 (anonymous) + custom claim `operator` | Identity with no signup; operator access |
| Database | Cloud Firestore (Native, asia-south1) via `firebase` (client listeners) and `firebase-admin` 13.2 (server writes) | All app state; live updates via `onSnapshot` |
| Files | Cloud Storage for Firebase | Plate, meter, space, check-in and crowd photos (`{folder}/{uid}/{file}.jpg`) |
| Geo | `geofire-common` 6.0 | Geohash on stations and spaces |
| AI | Gemini API via `@google/genai` 1.x | Trip and parking parsing (text + audio), vision (plate, meter, space, check-in, crowd, platform, gate), pool review, explanations, Q&A, reports, TTS |
| Routing | Own TypeScript Dijkstra over OSM binary graphs | Walking along streets, auto road distances, journey planning |
| Data build | `tsx` scripts + `fflate` (unzip) | GTFS → bus JSON; Overpass → graphs and gazetteer |
| Tests | Node's built-in test runner via `tsx --test` | 28 unit tests over the pure logic |
| Hosting | Docker (node:22-slim, multi-stage) on Cloud Run | Public URL; port 8080 |
| Secrets | Google Secret Manager | `GEMINI_API_KEY`, `OPS_PASSCODE` |
| Dev tools | Antigravity, Google AI Studio, Firebase CLI, Firebase emulators, Playwright (visual checks) | Build, prompt testing, offline dev, screenshots |

### 3.2 Architecture diagram

```
 Browser (phone / laptop)
 ├─ Next.js pages (React 19 + Tailwind + MapLibre)
 ├─ Firebase JS SDK: anonymous sign-in, Firestore onSnapshot listeners (read-only), Storage uploads
 └─ fetch /api/*  with  Authorization: Bearer <Firebase ID token>
          │
          ▼
 Next.js route handlers (Node runtime, Cloud Run asia-south1)
 ├─ auth.ts: verifyIdToken, operator claim
 ├─ Deterministic engines: matching.ts, fare.ts, planner.ts, walk.ts, road-route.ts,
 │   parking.ts, parking-availability.ts, safety.ts, gate-flow.ts, places.ts, traffic.ts
 ├─ gemini.ts: 17 calls, JSON schemas, model fallback chain, aiCalls logging
 ├─ Firebase Admin SDK: Firestore writes, Storage reads, signed URLs, custom claims
 ├─ Static data (public/data): pmpml/*.json|geojson, osm/walk.bin, osm/drive.bin, osm/places.json
 └─ Server-side cached fetches: maps.reclaim.city live buses (15 s), speeds + incidents (5 min)
          │                                  │
          ▼                                  ▼
 Firebase (Firestore, Auth, Storage)     Gemini API (generateContent, TTS)
```

### 3.3 Repository layout

```
lastmile-pune/
├─ Dockerfile, .dockerignore, next.config.ts, tailwind.config.ts, postcss.config.mjs, tsconfig.json
├─ firebase.json, .firebaserc, firestore.rules, firestore.indexes.json, storage.rules
├─ .env.example                 # every variable, no secrets (§12)
├─ scripts/
│  ├─ build-bus-data.ts         # npm run data:bus    → public/data/pmpml/*
│  ├─ build-places.ts           # npm run data:places → public/data/osm/places.json
│  ├─ build-walk-graph.ts       # npm run data:walk   → public/data/osm/{walk,drive}.bin
│  └─ smoke.mjs                 # quick API smoke test
├─ public/data/
│  ├─ pmpml/ meta.json routes.geojson stops.geojson route-stops.json timetable.json station-bus.json
│  └─ osm/   meta.json places.json walk.bin drive.bin
└─ src/
   ├─ app/
   │  ├─ layout.tsx, globals.css, page.tsx (home: planner + bus map)
   │  ├─ map/page.tsx (redirects to /?…)
   │  ├─ pool/page.tsx, pool/[requestId]/page.tsx
   │  ├─ driver/page.tsx, control/page.tsx, safety/page.tsx, gate/page.tsx
   │  ├─ park/list/page.tsx, park/find/page.tsx, park/booking/[id]/page.tsx
   │  └─ api/… (41 route handlers, §9)
   ├─ components/
   │  ├─ AppShell.tsx, StationPicker.tsx, NetworkGraph.tsx, StageArtwork.tsx, SimulatedBadge.tsx, SignedPhoto.tsx
   │  ├─ BusMap.tsx, JourneyPanel.tsx, PoolMap.tsx, PoolExplainer.tsx
   │  ├─ ParkingSpotPicker.tsx, ParkingAvailability.tsx, ParkingDemandChart.tsx
   │  ├─ safety/PlatformSim.tsx
   │  └─ gate/GateSim.tsx, gate/DriverDemandAlerts.tsx
   └─ lib/
      ├─ config.ts, types.ts, i18n.ts, geo.ts, fare.ts
      ├─ firebase-admin.ts, firebase-client.ts, auth.ts, storage.ts, media.ts, client-session.ts
      ├─ gemini.ts
      ├─ metro-stations.ts, seed.ts, seed-client.ts, demo-data.ts
      ├─ matching.ts, matching-runner.ts
      ├─ walk.ts, road-route.ts, planner.ts, traffic.ts, buses.ts, places.ts
      ├─ parking.ts, parking-availability.ts, maps-links.ts, base-map.ts
      ├─ safety.ts, safety-context.ts, gate-flow.ts
      └─ __tests__/ algorithms, walk, traffic, places, planner, parking-location,
                    parking-availability, safety-rules, gate-demand (.test.ts)
```

### 3.4 Key request flows

**A. A rider's voice request (FR-P1–P5)**
1. `/pool`: the rider taps the mic; `media.ts` records via `ScriptProcessorNode`, downsamples to 16 kHz mono 16-bit WAV, base64.
2. `POST /api/trips {station_id, audio|text, direction, on_train, women_only, first_name}` with the ID token.
3. The handler verifies the token, calls `parseTripWithGemini`, pins the destination with `resolveDestination` (local gazetteer), optionally refines with Maps grounding (`ENABLE_MAPS_GROUNDING=true`), computes `directKm` by road (`roadRoute`, min 0.4 km).
4. Duplicate suppression: a waiting request by the same rider in the last 2 min is updated instead of a new one created.
5. Unless `DEMO_CO_RIDERS=false`, if the request is still unpooled `addCoRiders` (lib/co-riders.ts) adds 2 simulated co-riders around the rider's destination, re-runs matching, and retries with tighter placements (4 levels) until the rider is pooled; unpooled co-riders are deleted.
6. `runMatching(stationId)` runs immediately; the response returns `request_id`, status, `pool_id`, the parsed trip and `confirmation_text`.
7. The client navigates to `/pool/[requestId]`, listens to its request and pool, polls `GET /api/trips/[id]` every 5 s as a fallback, posts `/api/match/tick` every 30 s, and plays the confirmation through `/api/speak`.

**B. Matching tick (FR-P4–P7, §6.2–6.6):** lock → expire stale → re-confirm open pools (book or dissolve) → per direction: road distance matrix → pairs and triples → win conditions → Gemini review waves → disjoint selection → write pools and decisions → release lock.

**C. Gate rush alert (FR-G):** a frame every 1 s (demo) or 4 s (camera) → `POST /api/gate/observe` → (Gemini vision for camera frames) → per-minute buckets in memory → expected riders vs autos → `driverAlerts` + `crowdSnapshots` → `/driver` polls `GET /api/driver/alerts` every 15 s.

**D. Safety frame (FR-F):** demo/camera frame → `POST /api/safety/observe` → (Gemini vision) → `processObservation` (train memory, streaks, confirm, dedupe, escalate) → `safetyIncidents`, `safetyTasks`, `safetyActions` → the `/safety` page's Firestore listeners update.

**E. Journey plan (FR-J):** `POST /api/plan` → load graph (cached), live buses, speeds, incidents → walk fields from both ends → 4 Dijkstra variants + direct walk → route auto legs by road → attach traffic alerts → itineraries sorted by arrival.

---

## 4. External resources, repositories and data sources

Every outside resource the app uses, what it's used for, and its terms. Data built offline goes into `public/data/` and is committed.

### 4.1 Open data and community feeds

| Resource | URL | Used for | How it's used | Licence / terms |
|---|---|---|---|---|
| **croyla/pmpml-gtfs** (GitHub) | https://github.com/croyla/pmpml-gtfs (zip: `https://raw.githubusercontent.com/croyla/pmpml-gtfs/main/pmpml_gtfs.zip`) | PMPML static GTFS: 689 route directions, 7,011 stops, trips, shapes. Feed valid 14 Nov 2026 – 13 May 2027 | `npm run data:bus` downloads, unzips (fflate), parses CSV and writes `public/data/pmpml/*` | MIT-0. Generated from PMPML's Apli PMPML API, published by BLRTransit |
| **reclaim.city PMPML map** | https://maps.reclaim.city/pmpml/ | Reference map studied for the bus layer; the host of the live mirrors below | — | Community project; ask the publisher before production use |
| **Live bus positions** | https://maps.reclaim.city/pmpml/live/vehicles.json | Live PMPML buses with predicted arrivals at the stops ahead (refreshed ~10 s upstream) | Server-side proxy, cached 15 s (`buses.ts`); `GET /api/buses/live`, `/api/buses/station/[id]`; planner first-bus timing | Re-published BLRTransit GTFS-RT, from PMPML's Apli PMPML app. Env `LIVE_BUS_FEED_URL` (`off` disables) |
| **Road speeds** | https://maps.reclaim.city/pmpml/live/speeds.json | Measured PMPML bus speed per stop-to-stop segment (7.6k segments): now + typical by IST hour, and a city figure | Cached 5 min (`traffic.ts`); bus ride times and auto corridor speeds | Same as above. Env `LIVE_TRAFFIC_BASE_URL` (`off` disables) |
| **Traffic incidents** | https://maps.reclaim.city/pmpml/live/incidents.json | Pune City Traffic Police diversions and closures (GeoJSON) | Cached 5 min; attached to bus legs within 200 m and auto legs within 400 m | Same as above |
| **BLRTransit** | (upstream of the feeds; not public) | Original GTFS-RT from Apli PMPML | Indirect, via reclaim.city | — |
| **OpenStreetMap** | https://www.openstreetmap.org | Streets, footpaths, roads, places, station coordinates | Via the Overpass API at build time | ODbL 1.0, "© OpenStreetMap contributors" shown on maps and in `meta.json` |
| **Overpass API** | https://overpass-api.de/api/interpreter | Queries OSM inside bbox `18.40,73.68,18.74,74.05` (PMC + PCMC) | `npm run data:walk` (ways → walk.bin + drive.bin), `npm run data:places` (≈17,948 places). Retries up to 15× every 20 s on 429/502/504 | Free public instance; be polite (one query at a time) |
| **Wikipedia: Pune Metro line tables** | https://en.wikipedia.org/wiki/Pune_Metro (Purple, Aqua, Pink line articles) | Station status and opening dates (checked 1–2 Dec 2026) | Hand-copied into `metro-stations.ts` | CC BY-SA |
| **OpenFreeMap** | https://tiles.openfreemap.org/styles/positron, fonts `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf` | Default base map and label glyphs | MapLibre style URL | Free, OSM-based, no key |

### 4.2 Google and Firebase services

| Service | Endpoint / console | Used for | Notes |
|---|---|---|---|
| Gemini API | `@google/genai` → generativelanguage.googleapis.com; keys from https://aistudio.google.com/apikey | All 17 AI calls (§7) | Server-only key. Models: `gemini-flash-lite-latest`, `gemini-3.5-flash-lite`, `gemini-flash-latest`; TTS `gemini-3.8-flash-tts` → `gemini-2.5-flash-preview-tts` |
| Grounding with Google Maps (optional) | Gemini tool `{ googleMaps: {} }` | Refines a destination's coordinates | Off unless `ENABLE_MAPS_GROUNDING=true`; check pricing first |
| Google Map Tiles API | `https://tile.googleapis.com/v1/createSession`, `/v1/2dtiles/{z}/{x}/{y}`, `/tile/v1/viewport` | Google base map + required logo and copyright line | Browser key `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`; restrict to your domains and the Map Tiles API; needs billing |
| Google Maps links | `https://www.google.com/maps/search/?api=1&query=lat,lng`, `/maps/dir/?api=1&destination=…&travelmode=walking` | "Open in Google Maps" and walking directions for parking | No key needed |
| Firebase Auth | console.firebase.google.com → Authentication → Anonymous | Anonymous identity + `operator` custom claim | — |
| Cloud Firestore | Native mode, `asia-south1` | All app state | Spark free tier: 50k reads, 20k writes a day |
| Cloud Storage for Firebase | default bucket `<project>.firebasestorage.app` | Photos | Needs the Blaze plan |
| Cloud Run, Cloud Build, Artifact Registry, Secret Manager | console.cloud.google.com | Hosting and secrets | `asia-south1`, min 1, max 3 instances |

### 4.3 npm packages

| Package | Version | Why |
|---|---|---|
| next | ^15.3.0 | App Router, route handlers, standalone output |
| react, react-dom | ^19.0.0 | UI |
| @google/genai | ^1.0.0 (1.52 installed) | Gemini SDK (`GoogleGenAI`, `Type`, `Schema`) |
| firebase | ^11.6.0 | Client auth, Firestore listeners, Storage upload |
| firebase-admin | ^13.2.0 | Server Firestore, Auth (verifyIdToken, custom claims), Storage |
| geofire-common | ^6.0.0 | `geohashForLocation` |
| maplibre-gl | ^5.24.1 | Maps |
| lucide-react | ^0.487.0 | Icons |
| tailwindcss, postcss, autoprefixer | ^3.4.17, ^8.5.3, ^10.4.21 | Styling |
| typescript, tsx, @types/* | ^5.8.2, ^4.19.3 | Types, scripts, tests |
| fflate | ^0.8.3 (dev) | Unzip the GTFS feed |

### 4.4 Design references
- Visual language: white page, black text, acid-yellow accent `#fffb00`, "PP Neue Montreal"/Helvetica Neue type at weight 500 with +0.025em tracking, rounded squircle cards, a frosted bottom dock; inspired by the Studio DMCG site (https://dmcg.co).
- Metro line colours: Purple `#7b2d8e`, Aqua `#00a3b4`, Pink `#e4007c`. Tailwind brand tokens: `metro.pink #D81B60`, `metro.purple #6A1B9A`, `metro.aqua #00838F`, `metro.auto #F59E0B`.
- Journey modes: walk `#6b7280`, bus `#e11d48`, auto `#d4a106`, metro = its line colour.
- Charts: single series `#2a78d6`, soft step `#a9c8ee`, columns ≤ 24 px wide with 4 px rounded tops, hover tooltips, a table view.
- Inspirations for features (concepts only): "ParkSense AI" (parking confidence, crowdsourcing, demand analytics) and "RailGuard" (platform-safety console).

---

## 5. Functional requirements

Priorities: **Must** (core demo), **Should** (strong value), **Could** (extra). All rows below are Built.

### 5.1 Journey planner and live map (FR-J)

| ID | Requirement | Priority |
|---|---|---|
| FR-J1 | The home page (`/`) offers a planner: From (device location, sent by POST and never in a URL; a search; or a map tap) and To; deep link `/?to=Vanaz`. Old `/map` links redirect to `/` keeping the query | Must |
| FR-J2 | Place search (`GET /api/places?q=`) is local only: metro stations (incl. former names), presets, PMPML stops (merged per name within 400 m) and ~18k OSM places, with Pune spelling variants and road nicknames (§6.13). Nothing typed leaves the server | Must |
| FR-J3 | `POST /api/plan` returns up to 4 itineraries ("Fastest"/"Recommended", "Bus & metro, no auto", "Metro + auto pool", "Bus only") plus a direct "Walk" option when ≤ 2 km by street, sorted by arrival, de-duplicated by mode sequence (§6.9) | Must |
| FR-J4 | Each leg shows mode, times, wait, distance, geometry and a timing source: `live`, `timetable` or `estimate`. Bus legs show route, towards, stops, headway, bus registration and AC when live. Metro legs show line, towards, stations, headway. Auto legs show station, km, solo fare and pooled share, and link to `/pool?station=…&dest=…` | Must |
| FR-J5 | Walking follows real streets, lanes, footpaths and steps (walk graph); auto legs follow roads (drive graph). Walk legs are drawn along the streets | Must |
| FR-J6 | Traffic: bus legs use measured segment speeds (live within 45 min, else typical for the hour); auto legs scale 22 km/h by corridor congestion; traffic-police alerts near a leg are attached and drawn | Should |
| FR-J7 | The plan notes explain the data sources and warn when buses/metro aren't running (before 05:00 or after 22:30) and when the origin is outside the service area (45 km from Pune centre) | Should |
| FR-J8 | The live map shows every station (open vs under construction), metro lines, 689 bus routes, 7,011 stops, live buses (refreshed every 15 s), and per station: bus stops and routes within 500 m plus predicted arrivals in the next 30 min | Must |
| FR-J9 | A station network view (`NetworkGraph`) draws the three lines in running order, with interchanges | Could |

### 5.2 Pool (FR-P)

| ID | Requirement | Priority |
|---|---|---|
| FR-P1 | A rider states a destination by voice or text in Marathi, Hindi, English or a mix; picks direction (from/to station), "I'm still on the train", "Women-only pool" and a first name | Must |
| FR-P2 | Gemini (`parseTrip`) returns a structured trip: destination, locality, lat/lng, direction, ready time, flexibility (clamped 3–30 min, default 10), luggage, preferences, language, confirmation text | Must |
| FR-P3 | The destination is re-pinned to the nearest matching place in the local gazetteer (within 5 km of Gemini's guess, else within 20 km of the station) | Must |
| FR-P4 | On the train: ready time = estimated arrival (default now + 6 min) | Must |
| FR-P5 | Matching runs on every new request and every 30 s from open rider and control screens (`POST /api/match/tick`) | Must |
| FR-P6 | A pool passing every win condition and the AI review is written as `open`; it books on a later tick when a trigger fires (3 riders; 2 riders after 3 min, +3 min during a train surge; or a rider's window closing within 60 s), after at least 2 confirmations | Must |
| FR-P7 | Pool status updates live on every rider's screen (Firestore listener + 5 s polling fallback): waiting → matched → booked → completed, with co-riders' first names only, drop order, estimated share, saving % and the pool's road route on a map with the rider's own stop marked | Must |
| FR-P8 | Unmatched riders can take a solo auto or keep waiting. Requests whose wait window closed > 5 min ago expire (`status: cancelled, expired: true`) and the page offers "Request again" | Must |
| FR-P9 | Meter photo (or typed fare) → the fare is split by stretches ridden (§6.4), Gemini writes one line per rider in their language, the pool becomes `completed` | Must |
| FR-P10 | Gemini reviews each candidate against what riders said (luggage, women-only, accessibility) and approves or rejects it with a reason; fallback approves | Should |
| FR-P11 | Number-plate photo (or typed plate) is compared with the driver's plate (normalised, ignoring spaces and dashes) | Should |
| FR-P12 | Spoken confirmations in the rider's language through Gemini TTS (voice "Kore"); a sound toggle is remembered in `localStorage` (`lm_sound`) | Should |
| FR-P13 | `to_station` pools order pickups, keep the pickup leg ≤ 5 min and reach the station before each rider's window closes | Could |
| FR-P14 | Optional Grounding with Google Maps refinement of the destination | Could |

### 5.3 Driver (FR-DR)

| ID | Requirement | Priority |
|---|---|---|
| FR-DR1 | `/driver` lists pools needing a driver at the selected station (`GET /api/driver/pools`, polled every 5 s) with riders, drop order, route km and fare | Should |
| FR-DR2 | Accept (`POST /api/drivers/[id]/accept {pool_id, plate, name}`) assigns the driver (409 if taken), marks the pool booked and the riders pooled, logs a `booked` decision and plays a spoken briefing | Should |
| FR-DR3 | "Riders waiting near you": rush alerts from the gate counter for the driver's station and every station within 3 km, newest per station, with distance, expected riders in 10 min, autos there, people/min leaving, the message in Marathi (default) / Hindi / English, "Hear it" and "Show <station> pools". Polled every 15 s | Should |

### 5.4 Park (FR-K)

| ID | Requirement | Priority |
|---|---|---|
| FR-K1 | An owner lists a space with one photo; Gemini (`assessSpace`) estimates two-wheeler and car slots, covered, gated, security notes, concerns, title, text and prices. A manual form is the fallback | Should |
| FR-K2 | Listing requires "I have permission to rent this space (society / landlord approved)" | Must |
| FR-K3 | Prices are clamped: two-wheeler ₹5–₹15/hr, car ₹15–₹45/hr (official metro parking ≈ ₹15 per 2 h) | Must |
| FR-K4 | The owner marks the exact spot on a map: tap or drag the "P" pin, use current location, or paste a Google Maps link (short `maps.app.goo.gl` links resolved server-side). The pin is green inside the 500 m circle and red outside; saving outside is blocked on the client and the server (`location_invalid`). A `mapsUrl` is stored | Must |
| FR-K5 | A commuter searches by voice, text or a manual form (vehicle, from/to time, covered only); results are within 500 m, free for the window, ranked by price, walk and availability (§6.10); top 5 | Should |
| FR-K6 | Booking re-checks capacity (409 when full); total = rate × ceil(hours), min 1 h; booking page has walking directions, check-in photo (Gemini reads plate, type, colour, damage; skippable), proof summary and a mock UPI pay screen ("Simulated") | Should |
| FR-K7 | Each result shows likely free slots, status (available / filling / full / unknown), a confidence score 0–100 with High/Medium/Low, the basis in plain words and when last checked; stale and conflicting reports are flagged (§6.11) | Should |
| FR-K8 | Anyone can report Free / Filling up / Full (optional counted free slots); one report per user per space every 5 min (429 `too_soon`); owner reports weigh 1.5× | Should |
| FR-K9 | Gemini picks one of the ranked records with a reason and a trade-off, in the commuter's language, never claiming certainty it doesn't have (§7.2 #13) | Should |
| FR-K10 | A demand chart shows usual station-wide occupancy by hour, the peak, the quiet hour and the next 3 hours, with a table view | Could |
| FR-K11 | Official pay-and-park lots (`kind: operator`, e.g. Maha-Metro) are marked "Official lot" | Could |
| FR-K12 | Results and bookings link to Google Maps walking directions | Should |

### 5.5 Station Control (FR-S)

| ID | Requirement | Priority |
|---|---|---|
| FR-S1 | `/control` sits behind the operator passcode (`POST /api/ops/login` sets the `operator` claim; the client refreshes its token) | Must |
| FR-S2 | Status lamps: demand level, autos available, open pools, nearby parking occupancy %; counters: pools today, rupees saved, solo autos avoided, waiting count; refreshed every 10 s (`GET /api/ops/summary`) | Should |
| FR-S3 | Live waiting riders and pools for the station (listeners on `pools`, `decisions`, `crowdSnapshots`, newest 50 each; listeners retry on error) | Should |
| FR-S4 | Decision log, newest first: ✅/❌, riders, reason, numbers (saving %, detour, ₹/km); expands to the trip receipt with photos | Should |
| FR-S5 | Pooling map (`PoolMap`): each pool's road route with numbered stops and fares, waiting riders, each pool's same-direction zone; `PoolExplainer` shows the pool's numbers, the checks it passed and recent rejections | Should |
| FR-S6 | "Ask the station": Gemini answers only from the last 50 decisions and cites pool IDs; quick questions provided; fallback shows the raw rows | Should |
| FR-S7 | Crowd photo of the auto stand → people range, autos, demand; high demand raises an alarm bar to Acknowledge and Notify drivers (cooldown 5 min) | Could |
| FR-S8 | End-of-day report by Gemini from the day's stats and decisions | Could |

### 5.6 Platform safety console (FR-F)

| ID | Requirement | Priority |
|---|---|---|
| FR-F1 | `/safety` (operator only) monitors one platform from a webcam, an uploaded video, or a demo simulator | Should |
| FR-F2 | Camera/upload: a frame every 4 s goes to Gemini vision (`analyzePlatformFrame`), which counts people, people past the yellow line, people on the track, train presence + confidence, object on track, fall, overcrowding, and says so when the image isn't a platform | Should |
| FR-F3 | Demo: a canvas platform with people, a yellow line and a train; staged events: someone crosses the line, person on the track, bag on the track, a fall, a crowd surge; exact observations with person IDs (P1, P2…) and track IDs kept separate | Should |
| FR-F4 | Rules (§6.14): risk levels, evidence confirmation (3 demo / 2 camera frames), dedupe within 60 s with escalation to critical, train memory 6 s, operator "train approaching" for 30 s | Should |
| FR-F5 | Incidents are numbered `INC-YYYYMMDD-NNN` (IST date, per station per day, transactional counter), keep an evidence JPEG, conditions and frame count, and can be acknowledged and resolved | Should |
| FR-F6 | Each incident type opens response tasks automatically; tasks can be ticked off; every action is logged | Should |
| FR-F7 | Lamps (risk, edge breach, train present, people), an alarm bar with Acknowledge, an incident timeline, a "Gemini sees" line | Should |
| FR-F8 | "Ask about this shift": Gemini answers from incidents, tasks, the action log and live state (IST strings), citing incident numbers | Could |
| FR-F9 | A Gemini shift report in Markdown (Summary, Incidents table, Response, Patterns, Recommendations), downloadable as `.md` | Could |

### 5.7 Exit-gate counter and driver alerts (FR-G)

| ID | Requirement | Priority |
|---|---|---|
| FR-G1 | `/gate` (operator only) counts passengers leaving through the exit gates from a webcam, uploaded footage or a demo simulator | Should |
| FR-G2 | Camera/upload: a frame every 4 s → Gemini (`analyzeGateFrame`): people exiting, entering, waiting for autos, autos visible; counts divided by 2 (a person is in view for ~2 frames) | Should |
| FR-G3 | Demo: concourse, 7 fare gates, auto stand; train-loads of 18–42 people every 45–70 s, plus "Train arrives now" (45 people); exact crossing counts every 1 s | Should |
| FR-G4 | Tiles: people leaving in the last minute (flag a train-load surge), expected auto riders in 10 min, autos at the stand, demand level, last alert; a per-minute chart for the last 30 min; a preview of exactly what drivers see | Should |
| FR-G5 | Demand and alerts per §6.15: high demand alerts drivers automatically at most every 5 min; a live alert's numbers refresh every 30 s; "Notify drivers now" sends one manually | Should |
| FR-G6 | Alerts appear on `/driver` for the station and stations within 3 km, and on `/control` as a crowd surge | Should |

### 5.8 Demo mode (FR-D)

| ID | Requirement | Priority |
|---|---|---|
| FR-D1 | "Spawn 4 riders" at Shivaji Chowk Hinjawadi: Aarav (Marathi → Datta Mandir, Wakad), Bhavna (Hindi → Kaspate Vasti, small bag), Chetan (English, on the train → Jagtap Dairy), Deepa (English → Blue Ridge). Each sentence goes through the real `parseTrip`; the first three pool, Deepa is rejected for heading | Must |
| FR-D2 | "Reset" deletes every simulated row and demo collection (paginated) and clears in-memory safety and gate state | Must |
| FR-D3 | Seed data: 46 open stations, 3 drivers, 5 parking spaces (idempotent; re-upserts stations when `STATIONS_VERSION` changes) | Must |
| FR-D4 | "Load sample data": every open station gets ≥ 10 riders (≈465 total) heading to real places, in three same-direction groups (3, 3, 2) checked against the real matcher plus 2 loners, giving pools in every state (open, booked awaiting driver, driver on the way / completed); Vanaz gets riders to Deccan; plus a crowd surge and parking bookings. Bulk stations skip AI review (~20 s, ~3,000 writes) | Should |
| FR-D5 | Unless `DEMO_CO_RIDERS=false`: an unpooled request gets 2 simulated co-riders, re-placed until the matcher pools them | Should |
| FR-D6 | Sample parking: 4 places per station (Maha-Metro pay-and-park lot, two driveways, a society basement), with hourly usage patterns, bookings in progress and fresh, aging, stale and conflicting reports | Should |

---

## 6. Algorithms

All of this is plain TypeScript in `src/lib`, unit-tested, and repeatable: the same inputs always give the same decision.

### 6.1 Configurable parameters (`src/lib/config.ts`, verbatim)

```ts
export const CONFIG = {
  BATCH_SECONDS: 30,            // matching tick interval (also runs on every new request)
  TIME_WINDOW_MIN: 10,          // max gap between two riders' ready times
  BEARING_MAX_DEG: 30,          // max heading gap from the station, every pair
  DETOUR_MAX: 1.3,              // max detour ratio per rider
  MIN_SAVING: 0.15,             // each rider's share ≤ 85% of their solo fare
  POOL_MAX: 3,                  // riders per auto
  WAIT_AT_TWO_MIN: 3,           // a 2-rider pool books after this wait
  ARRIVAL_SURGE_EXTRA_MIN: 3,   // extra wait while a train surge is active
  MAX_TO_STATION_WAIT_MIN: 5,   // to_station: max pickup leg
  AVG_AUTO_SPEED_KMPH: 22,
  ROAD_FACTOR: 1.35,            // straight-line fallback: road ≈ haversine × this
  TARIFF_BASE: 30,              // ₹ (illustrative)
  TARIFF_PER_KM: 15,            // ₹/km (illustrative)
  POOL_SURCHARGE: 15,           // ₹ per extra pooled rider
  PARK_RADIUS_M: 500,
  LOCK_TTL_MS: 20_000,          // per-station matching lock
  DUPLICATE_WINDOW_MS: 120_000, // duplicate request / decision suppression
  CROWD_ALERT_COOLDOWN_MS: 300_000,
  GEMINI_TIMEOUT_MS: 15_000,    // per model attempt
  GATE_AUTO_SHARE: 0.15,        // share of people leaving who take an auto
} as const;

export const PRICE_BANDS = { TWO_WHEELER_MIN_HR: 5, TWO_WHEELER_MAX_HR: 15, CAR_MIN_HR: 15, CAR_MAX_HR: 45 } as const;
```

### 6.2 Pool matching (`matching.ts`, `matching-runner.ts`)

`runMatching(stationId, { aiReview = true })`:

1. **Seed check:** `ensureSeedData()` (§8.5).
2. **Lock:** in a Firestore transaction, take `locks/{stationId}` unless an unexpired lock exists (`expiresAt = now + 20 s`, random UUID holder). If locked, return `skippedDueToLock`. Always release in `finally` (only if still the holder).
3. **Read:** waiting `tripRequests` for the station; `open` pools; newest 3 `crowdSnapshots`; newest 30 `decisions`.
4. **Expire stale:** a waiting request with `readyAt + flexMinutes·60 000 + 5 min < now` becomes `status: "cancelled", expired: true, poolId: null` (batched by 400).
5. **Arrival memory:** a train surge is active if a waiting `onTrain` rider's `readyAt` passed within the last 3 min, or a crowd snapshot is < 3 min old.
6. **Decision dedupe set:** `kind:sortedRequestIds` of decisions in the last 2 min; identical rejections aren't re-logged.
7. **Re-confirm open pools (Step A):**
   - If any member is no longer waiting, cancel the pool and clear survivors' `poolId`.
   - Else compute `shouldBookPool` (§6.5). If it says book **and** `confirmations + 1 ≥ 2`: set the pool `booked` (bookedAt, confirmations), members `pooled`, log a `booked` decision with `routeKm, estFare, avgSavingPct, maxDetour, driverRsPerKm`.
   - Else if the pool is full (3) or no other same-direction rider is waiting: bump `confirmations` and claim its riders.
   - Else (a 2-rider pool with other riders waiting): cancel it so a 3-rider upgrade is considered cleanly.
8. **Build candidates (Step B), per direction** with ≥ 2 unclaimed riders:
   - Distances: `roadDistances([station, ...riders])` builds a cached pairwise road-km matrix on the drive graph (§6.7) and returns a sync `DistanceFn`; fallback haversine × 1.35.
   - Heading of each rider from the station: `θ = atan2(sin Δλ · cos φ₂, cos φ₁ · sin φ₂ − sin φ₁ · cos φ₂ · cos Δλ)`, normalised to [0, 360). Gap = `min(|θA−θB| mod 360, 360 − that)`.
   - Pair pre-filter: ready times within 10 min **and** heading gap ≤ 30°. Failing pairs are rejected with "Ready times N min apart (> 10 min)" or "Heading gap N° exceeds 30°" and numbers `{headingGapDeg, timeGapMin}`.
   - Candidates: every compatible pair, and every triple whose three pairs are all compatible.
   - For each candidate, try every stop order (≤ 3! = 6) and keep the shortest route; evaluate win conditions (§6.3).
   - Sort passing candidates by total rupee saving desc, then size desc.
9. **Log rejections** in one batch (≤ 450 per commit), deduped.
10. **AI review in disjoint waves:** take the best candidates that share no rider with each other or with already-approved pools, up to the remaining budget (8 Gemini reviews per pass when `aiReview`, unlimited otherwise), review them in parallel, keep approved ones (their riders become taken), log AI rejections ("AI review rejected: <reason>"), repeat until no candidate fits. With `aiReview: false` (bulk sample data) every candidate is approved with "Passed every check (sample data: AI review skipped)".
11. **Select:** `selectDisjointPools(approved)`: greedy by total saving, then size; no rider in two pools.
12. **Write** each pool as `open` with `confirmations: 1`, members (§8.2), `reviewReason`; set each member's `poolId`; log a `formed` decision with the candidate's numbers. One batch per pool.

Result: `{ stationId, skippedDueToLock, poolsFormed, poolsBooked, rejectedCount }`.

### 6.3 Win conditions (`evaluateCandidate`)

For a candidate in its best stop order:
- `from_station`: stretch *s* runs from the previous stop (station for s = 0) to drop *s*; rider *i* rides stretches 0..i (`rideKm_i` = cumulative).
- `to_station`: pickups 0 → 1 → … → n−1 → station; rider *i* rides stretches i..n−1.
- `directKm_i` = the request's stored road km (or `dist(station, rider)`), `soloFare_i = round(30 + 15 · directKm_i)`.
- Shares from the fair split (§6.4). `detour_i = rideKm_i / directKm_i`.

Fail reasons, checked in this order (the first failing one is recorded):
1. `max detour > 1.30` → "<Name> detour N% exceeds 30% limit (1.39×)"
2. `min saving ratio < 0.15` → "<Name> saves N% (<15% required)"
3. `driver ₹/km = pooledFare / routeKm < longest rider's soloFare / directKm` → "Driver ₹x/km < solo ₹y/km"
4. `to_station` only: pickup leg minutes = (route km − last stretch) / 22 km/h × 60 > 5 → "Pickup wait …"; or arrival (latest readyAt + routeKm / 22 h) after any rider's solo arrival (`readyAt + directKm / 22 h`) `+ flex` → "<Name> would miss target train at station".

Recorded numbers: `routeKm, estFare, maxDetour, minSavingPct, driverRsPerKm, soloRsPerKm, totalSavingRs`. Candidate key = sorted request ids joined by `+`.

### 6.4 Fair fare split (`fare.ts`)

- Pooled estimate = `TARIFF_BASE + POOL_SURCHARGE × (n − 1) + TARIFF_PER_KM × routeKm`. With a meter reading, total = `round(meterFare)`.
- Fixed part (`base + surcharge`) is split equally.
- Each stretch's km is split equally among riders aboard for that stretch, giving each rider a distance weight.
- Distance pot = `15 × routeKm` (estimate) or `total − fixed` (meter), shared by weight. If total ≤ fixed, split equally.
- Round riders 0..n−2 to ₹1; the last rider gets the remainder, so shares always add up to the total.
- `savingPct = round((solo − share) / solo × 100)`.

**Worked example (unit-tested):** A: 2.0 km at 40°, B: 3.0 km at 50° → A+B route ≈ 3.09 km, pooled ≈ ₹91 (fixed ₹45 → ₹22.50 each; stretch 1 of 2.0 km shared → ₹15 each; stretch 2 of 1.09 km B only → ₹16). A pays ≈ ₹38 (saves ≈ 37% vs ₹60), B ≈ ₹53 (saves ≈ 29% vs ₹75). Driver ≈ ₹29.5/km vs ₹25/km solo. C at 3.2 km, 75° makes A+B+C fail with a 1.39× detour.

### 6.5 Booking triggers (`shouldBookPool`)
A valid pool books at the first of:
1. 3 riders → "Pool reached 3 riders";
2. 2 riders and waited ≥ 3 min (+3 min while a train surge is active) → "2 riders waited N min";
3. any rider's window (`readyAt + flex`) closes within 60 s → "Rider flexibility window closing".
…and only once it has been confirmed on at least two ticks (Step A).

### 6.6 Reliability rules
- **Confirm before booking:** a pool must survive a second tick with every rider still waiting.
- **Duplicate suppression:** a second request by the same rider within 2 min updates the first. Identical rejections aren't re-logged within 2 min. Crowd alerts are not re-sent within 5 min.
- **Per-station lock:** a transaction lock with a 20 s TTL, so ticks from many screens never overlap.
- **Expiry:** waiting requests 5 min past their window are cancelled with `expired: true`.
- **Listener fallback:** rider screens also poll `GET /api/trips/[id]` every 5 s.

### 6.7 Street graphs: walking and road routing (`walk.ts`, `road-route.ts`)

**Build (`scripts/build-walk-graph.ts`)**
- Overpass query, bbox `18.40,73.68,18.74,74.05`:
  `way["highway"~"^(trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|pedestrian|footway|path|steps|track|cycleway|road|corridor|bridleway)$"]["area"!="yes"]; out body qt;>;out skel qt;`
  with `[timeout:300][maxsize:1073741824]`; retries up to 15× every 20 s. Optional cache file argument (`npm run data:walk -- ways.json`).
- **walkable:** not `foot=no|private`; if `access=no|private`, only when `foot=yes|designated|permissive`; no private driveways; no trunk roads marked `sidewalk=no`.
- **drivable:** highway in {trunk(_link), primary(_link), secondary(_link), tertiary(_link), unclassified, residential, living_street, service, road}; not `motor_vehicle|motorcar|vehicle=no`; not private unless motor access is explicitly allowed; not parking aisles or drive-throughs. One-way streets are not modelled.
- Undirected adjacency (sets dedupe shared stretches), keep only the largest connected component.
- **Binary format (little-endian):** `"PWG1" | nNodes u32 | nAdj u32 | lat i32[n] (×1e6) | lng i32[n] | adjStart u32[n+1] | adj u32[nAdj]`. Each edge appears in both directions; lengths are computed at load time. Reference sizes: walk.bin ≈ 8.0 MB / 388k nodes; drive.bin ≈ 7.1 MB / 347k nodes.

**Runtime**
- Load once per process (`getWalkGraph()`, `getDriveGraph()`); if a file is missing, warn and fall back to straight line (× 1.3 walking, × 1.35 driving).
- Local flat-earth metres around Pune: `KY = 110 574 m/°`, `KX = 111 320 · cos(18.55°) m/°`.
- **Snap:** a spatial grid of 0.002° cells (~220 m). Search rings r = 1, 2; project the point onto every edge u→v in the ring; keep the nearest segment plus any other segment within **+30 m** of it (max 6, de-duplicated within 3 m), so a stop on a divided road reaches both carriageways. Return null if the nearest is > **350 m** away.
- **Dijkstra** with a binary min-heap and typed-array scratch (`dist`, `pred`) reused between runs; seeds are both ends of each snap segment, offset by the walk to the street. Bounded by `maxM`; with a target it stops once the best known finish beats the heap top. Same-segment shortcut when origin and target share an edge.
- `distances(g, from, targets[], maxM)`: one-to-many metres. `WalkField`: keeps distances and predecessors up to `maxM` so many paths can be read back. `walkRoute(g, a, b, maxM)`: point-to-point `{ m, coords[] }` following the streets.
- `roadRoute(points[2..6])` routes an auto through the points in order on the drive graph (max stretch 40 km), returning `{ km, legKm[], legs[][], onRoads }` (2-dp km). `roadDistances(points)` precomputes and caches all pairwise km (cache cleared above 50 000 entries; roads treated as two-way).

### 6.8 Live buses (`buses.ts`)
- `GET` the feed at most every 15 s, user agent `LastMile.Pune/0.1 (metro last-mile pooling)`, 8 s timeout; on failure serve the last good snapshot.
- Row format (fmt 2): `[reg, routeId, lat, lon, bearing, fixEpoch, flags, [i, dt, i, dt, …]]` where `i` indexes `route-stops[routeId].s` and `dt` is seconds after the fix; older files use `[[i, etaEpoch], …]`. Flags: `a` = AC, `e` = electric. Drop fixes older than 5 min.
- `stationArrivals(stationId, windowMin = 30)`: for each bus, the first stop ahead that's within 500 m of the station and due within the window; sorted by ETA.

### 6.9 Journey planner (`planner.ts`)

**Graph** (built once, cached): nodes = every PMPML stop + every open metro station (`metro:<id>`). Bus lines from `route-stops.json` with segment metres = straight × 1.25, base headway from the 07–12 h timetable (60 / mean trips per hour, clamped 5–90 min; else 600 / trips, clamped 10–90), first departure from the timetable. Metro lines in both directions along `LINE_SEQUENCE` (interchange District Court inserted after PMC on Aqua and after Agriculture College on Pink). Walking transfers ≤ 520 m along streets between nodes within a 0.004° grid neighbourhood.

**Constants:** walk 4.8 km/h, walk cost weight 1.3, access/egress walk ≤ 1 560 m by street (1 200 m straight × 1.3), transfers ≤ 520 m, direct walk ≤ 2 000 m; auto between 0.8 and 7 km from a metro station, pool wait 4 min, auto penalty 240 s; transfer penalty 180 s; metro 33 km/h + 30 s dwell; metro 06:00–23:00, headway 7 min peak (08–11, 17–21 h) else 10 min; bus last departure 22:30; assumed bus speed 24 km/h night, 15 peak, 19 otherwise, +15 s dwell; live look-ahead 45 min; timetable trusted before 13:00 (after that, base headway × 1.15, × 1.4 after 20:00); auto speed range 10–32 km/h.

**Search:** time-dependent Dijkstra on generalised cost (seconds + penalties) with real clock labels.
- Seeds: walk from the origin to any node within the access limit; with auto+metro allowed, a pooled auto from the origin to any metro station 0.8–7 km away.
- From each node: walk transfers (not twice in a row); board each line through it. Wait = the live bus's ETA if one is due within 45 min (source `live`, alight time from that bus's own ETA list), else half the headway (`timetable`/`estimate`); skip if the line isn't running. Ride times use measured segment speeds (§6.12) or the assumed speed.
- Finish: walk egress ≤ 1 560 m, or a pooled auto from a metro station 0.8–7 km from the destination. Walking-only paths are offered separately.
- Variants: Fastest (all modes), Bus & metro no auto, Metro + auto pool, Bus only. Each result's legs: walk merged, bus geometry cut from the route shape, auto legs re-routed by road (`roadRoute`), alerts attached. Duplicates by mode/route/stop signature are dropped. Add "Walk" if the street walk ≤ 2 km. Sort by arrival; if the first isn't "Fastest", rename "Fastest" to "Recommended".
- Auto price in legs: `soloFare = round(30 + 15·km)`, `poolShare = round((30 + 15 + 15 · km · 1.15) / 2)`.
- Output: `{ from, to, at, itineraries[], liveBuses, traffic: {cityKmh, typicalKmh, source}, notes[] }`. Notes explain live vs estimated times, metro headways, traffic source, the auto tariff, and warn between 22:30 and 05:00.

Reference performance: ~0.6 s cold (graph + transfers), ~140 ms per plan warm.

### 6.10 Parking search and ranking (`parking.ts`)
1. Candidates: published spaces for the station (and `needsCovered` → covered only), straight-line distance ≤ 500 m, slots for the vehicle > 0.
2. Capacity: a booking clashes when `start < booking.end && booking.start < end` (same space, same vehicle, not cancelled). Free = slots − clashes; drop when ≤ 0.
3. Availability per §6.11.
4. Score (lower is better): `0.5 · normPrice + 0.4 · normWalk − 0.1 · (covered || gated) + fullness · confidence/100`, where fullness = 0.8 full, 0.3 filling, 0.2 unknown, 0 available, and norm = min–max over the eligible set (0 if all equal). Sort ascending, take the limit (5 in the API).
5. `clampHourlyPrice`: two-wheeler 5–15 (default 8), car 15–45 (default 25), rounded.
6. `computeParkingTotal = round(rate × max(1, ceil(hours)))`.
7. `checkSpaceLocation(station, lat, lng)`: missing coordinates → "Drop a pin on the map (or paste a Google Maps link)…"; > 500 m → "That spot is N m from <Station> metro. Parking must be within 500 m of the station."

### 6.11 Parking availability and confidence (`parking-availability.ts`)
- Inputs: the space, vehicle, bookings, reports from the last 180 min, now.
- `booked` = bookings in progress now. `usual` = `usualOccupancy[IST hour]` (default 0.5).
- **No reports:** taken = max(booked, round(total × usual)); confidence 35 if the space has a usage history, else 20; label Low; basis "No recent reports: estimated from how full it usually is at this hour (and N app bookings)" or "No reports or history yet".
- **With reports:** weight = `0.5^(ageMin / 25) × (owner ? 1.5 : 1)`; share taken per report = `1 − freeSlots/total` if counted, else free 0.25 / filling 0.75 / full 1.0. Reported share = weighted mean. Freshness = `0.5^(latestAgeMin / 25)`. Taken = max(reported × freshness + usual × (1 − freshness), booked/total).
- Status from share taken: ≥ 0.95 full, ≥ 0.7 filling, else available; unknown when total = 0 or reports conflict.
- Conflict = both "free" and "full" among reports within 30 min of the latest. Agreeing = reports in that window with the latest's level. Stale = latest older than 60 min.
- Confidence = `35 + 55 × freshness` (+10 if ≥ 2 agree, +5 owner, −30 conflict), clamped 10–98. Label: ≥ 70 High, ≥ 45 Medium, else Low.
- Basis text: conflict → "Conflicting reports in the last 30 min: check before you go"; stale → "Last report N min ago: may have changed since"; else "Reported by {the owner | N people | 1 person} N min ago". Up to 4 recent reports are returned.
- **Station demand:** capacity-weighted mean of `usualOccupancy` per hour over spaces with a 24-hour history; peak and quiet hour within 06–23 h; the next 3 hours.

### 6.12 Traffic (`traffic.ts`)
- `speeds.json`: `{ t, days, city: { now, h[24] }, s: { "fromStop|toStop": [nowKmh, nowSamples, h0 … h23] } }`, −1 = no data. `incidents.json`: GeoJSON features (point and line per alert, ids share a prefix with `:line`), properties `id, type, severity, start, end, text_en|text, src (https only), place, direction, agency, route_ids, stop_ids, status`.
- Fetched with a 10 s timeout, cached 5 min; on failure keep the last good copy and retry in 1 min.
- `segmentSpeed`: live when the plan is within 45 min of the feed time, `now > 0` and ≥ 2 samples; else the typical speed for the IST hour; clamped 4–60 km/h; null when no data.
- `citySpeed`: live city now, else the hour's figure, plus the day's average.
- Auto corridor speed: median measured speed of bus segments whose midpoint lies within 500 m of the straight auto path (needs ≥ 4), divided by the city day average, × 22 km/h, clamped 10–32 km/h; with fewer segments use city now / day average. Source "live" when at least half the segments were live.
- `activeIncidents(at)`: start ≤ at + 1 h and (no end or end ≥ at); ended ones dropped. Alerts attach to bus legs within 200 m and auto legs within 400 m.

### 6.13 Place search and destination pinning (`places.ts`)
- `norm`: lower-case, strip Latin accents (keep Devanagari marks), non-letters → space, road words {road, rd, marg, path, rasta, street, st} → "road", spelling variants (hinjewadi/hinjwadi → hinjawadi, sinhgad/singhad → sinhagad, pimpari → pimpri, chinchvad → chinchwad, vimannagar → viman nagar, kalyaninagar → kalyani nagar, hadpsar → hadapsar, kotharud → kothrud, mandir → temple, chauk → chowk).
- Gazetteer entries and weights: open metro stations 3 (under construction 1.5) with aliases; presets 2; PMPML stops 1 + min(1, routes/40), merged by name within 400 m; OSM places with their own weight (Appendix D).
- Score per key: exact 100, prefix 70, substring 45, all words prefix-match 40, words of ≥ 3 letters as substrings 20. Rank = best × weight − 0.05 × name length; dedupe by kind+name+lat (3 dp); default limit 8.
- `resolveDestination(names[], guess, station)`: for each candidate name, search (excluding metro stations unless the name says "metro"); pick the hit nearest Gemini's guess within 5 km, else the first hit within 20 km of the station; null keeps Gemini's coordinates.
- `landmarksNear(at, minKm, maxKm, minWeight = 1.8)`: well-known places (not roads or housing) in a distance band, best first; used to build sample riders.

### 6.14 Platform safety engine (`safety.ts`)
- **Observation:** `peopleCount, beyondLine, onTrack, trainPresent, trainConfidence (0–1), objectOnTrack, fall, overcrowded, description, personIds?, trackIds?`.
- **Train presence:** seen = `trainPresent && confidence ≥ 0.5`; remembered for **6 s** after last seen; or forced by the operator for **30 s**.
- **Hazards:** onTrack > 0 → `person_on_track`; beyondLine > 0 → `edge_breach_train` if a train is present else `edge_breach`; `object_on_track`; `fall`; `overcrowding`.
- **Severity:** person_on_track and edge_breach_train are **critical**; the rest **high**. Risk = critical if any critical, high if any hazard, else clear.
- **Streaks:** a hazard's streak grows only while it's seen in consecutive frames; an edge breach that turns into edge_breach_train keeps its streak. Confirmed when streak ≥ `confirmFrames` (3 demo, 2 camera/upload).
- **Dedupe/escalate:** look at the newest 20 incidents; same family (edge_breach_train ≡ edge_breach), not resolved, last seen within **60 s** → update it (`lastSeenAt`, `frames += 1`) at most every 5 s; if the new type is critical and the open one isn't, escalate (type, severity, title, conditions, evidence, status open), log `incident_escalated` and add the new type's tasks.
- **New incident:** number `INC-<IST yyyymmdd>-<NNN>` from a transaction on `safetyCounters/{stationId}-{day}`; conditions list (people, past line with person IDs, on track with track IDs, train state "present (N% sure)" / "just left the frame (remembered)" / "approaching (operator set)" / "no train", object, fall, "held for N frames"); evidence = a small JPEG data URL (≤ 180 000 characters, ~130 KB, well under Firestore's 1 MB document cap); log `incident_opened`; add tasks.
- **Titles and tasks:**

| Type | Title | Tasks opened |
|---|---|---|
| person_on_track | Person on the track | Call the station controller to stop trains on this line · Send the nearest staff to the track with the emergency kit · PA announcement: keep clear of the platform edge |
| edge_breach_train | Edge breach with a train present | PA announcement now: step back behind the yellow line · Ask the station controller to hold the approaching train · Send the nearest staff to the platform edge |
| edge_breach | Person past the yellow safety line | PA announcement: stay behind the yellow line · Staff to check the platform edge zone |
| object_on_track | Object on the track | Report the object to the station controller · Staff to inspect from the platform; do not enter the track |
| fall | Person fallen on the platform | Send staff with the first-aid kit · Check the person and record the outcome |
| overcrowding | Platform overcrowding | Open extra fare gates / hold entry at the concourse · PA announcement: spread along the platform |

- **Live state** (per station, in server memory): risk, edgeBreached, trainPresent, trainConfidence, trainFromMemory, trainForcedUntil, peopleCount, beyondLine, pending hazards with frames/needed, description, updatedAt.
- **Context for Gemini** (`safety-context.ts`): incidents (≤ 40), tasks (≤ 60), actions (≤ 60) from the last 12 h, all times as IST `HH:mm:ss` strings, minutes-to-acknowledge computed, no images and no internal ids.

### 6.15 Exit-gate demand (`gate-flow.ts`)
- **Observation:** `exits, entries` (since the last frame), `standQueue, autosWaiting, description`.
- Per station in memory: per-minute buckets (epoch minute → exits, entries), kept 60 min.
- `series` = exits per minute for the last 30 min. `exitsLastMin` = current minute. `exitsPerMin` = last-5-minute sum ÷ elapsed minutes (`min(5, 4 + secondsIntoMinute/60)`).
- Surge = exitsLastMin ≥ 12 and ≥ 2.5 × the mean of the earlier 25 minutes.
- `poolWaiting` = waiting `from_station` requests at the station, re-read at most every 30 s.
- **Expected riders in 10 min** = `round(exitsPerMin × 10 × 0.15 + standQueue + poolWaiting)`. Capacity = `autosWaiting × 2`.
- **Demand:** high if expected ≥ 6 and ≥ 1.5 × capacity; medium if ≥ 3 and ≥ 0.8 × capacity; else low.
- **Alert:** when demand is high and (no alert yet, or the last is ≥ 5 min old, or demand just rose to high), write a `driverAlerts` row (TTL 12 min) with messages in English, Hindi and Marathi, plus a `crowdSnapshots` row (`notifyDrivers: true`, people range = queue..expected, autos, notes "Gate counter: N exits/min, ~M auto riders expected in 10 min. Drivers notified."). While a live alert exists, demand isn't low and it's < 12 min old, refresh its numbers, message and `expiresAt` every 30 s (keeping "high" once high).
- **Messages (template):**
  - EN: "{Rush|Busy} at {Station} metro: about {n} people will want an auto in the next 10 minutes, {a} auto(s) waiting. Head to the exit-gate stand."
  - HI: "{Station} मेट्रो पर {भीड़|मांग}: अगले 10 मिनट में लगभग {n} लोगों को ऑटो चाहिए, अभी {a} ऑटो खड़े हैं। एग्ज़िट गेट स्टैंड पर पहुँचें।"
  - MR: "{Station} मेट्रोवर {गर्दी|मागणी}: पुढच्या 10 मिनिटांत सुमारे {n} प्रवाशांना रिक्षा हवी आहे, सध्या {a} रिक्षा उभ्या आहेत. एक्झिट गेट स्टँडवर या."
- Camera frames: Gemini counts ÷ `FRAMES_IN_VIEW = 2` for exits and entries.
- `GET /api/driver/alerts`: unexpired alerts within 3 km of the driver's station, newest per station, with distance.

### 6.16 Base map (`base-map.ts`)
- No key → OpenFreeMap positron style.
- With `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`: `POST https://tile.googleapis.com/v1/createSession?key=…` with `{ mapType: "roadmap", language: "en-IN", region: "IN", scale: "scaleFactor2x", highDpi: true, styles: [poi.business off, transit.station.bus off, poi label icons desaturated] }`. Cache the session in `localStorage` (`lastmile.gmt-session.v1`) until 1 h before expiry. Raster source `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=…&key=…`, tileSize 256, maxzoom 21, glyphs from OpenFreeMap.
- `addGoogleBranding(map, google)`: the Google logo bottom-left and "Map data ©…" from `GET /tile/v1/viewport?session&key&zoom&north&south&east&west` (debounced 400 ms on `moveend`). Any failure falls back to OpenFreeMap.
- MapLibre gotcha: its CSS forces `.maplibregl-map { position: relative }`, so the map container must be `h-full w-full` inside a sized parent (not `absolute inset-0`).

### 6.17 Google Maps links (`maps-links.ts`)
- `coordsFromText` tries, in order: the dropped pin `!3d<lat>!4d<lng>`; `?q|query|ll|destination|center=lat,lng`; `@lat,lng`; plain `lat, lng`. Rejects out-of-range and (0, 0).
- `isGoogleMapsLink`: https and host `maps.app.goo.gl | goo.gl | g.co`, or `google.*` with a `/maps` path, or `maps.google.com`.
- `GET /api/maps/resolve?url=` follows redirects only for those hosts and returns the coordinates, else 422 "Couldn't find a location in that link…".

---

## 7. Gemini integration (`src/lib/gemini.ts`)

### 7.1 Rules for every call
- SDK `@google/genai`: `new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })`, server-side only, inside route handlers (Node runtime).
- **Model chain:** each call tries the primary model, then fallbacks, each attempt with a **15 s timeout**:
  - text/vision: `GEMINI_MODEL` (default `gemini-flash-latest`; production `.env` uses `gemini-flash-lite-latest`), then `GEMINI_FALLBACK_MODELS` (default `gemini-flash-lite-latest,gemini-3.5-flash-lite`; production `.env` uses `gemini-3.5-flash-lite,gemini-flash-latest`);
  - speech: `GEMINI_TTS_MODEL` (default `gemini-3.8-flash-tts`), then `GEMINI_TTS_FALLBACK_MODELS` (default `gemini-2.5-flash-preview-tts`).
  - Duplicates are removed. (`gemini-2.5-flash` is not available to new keys; don't use it.)
- **Structured output:** `config: { responseMimeType: "application/json", responseSchema }` for every understanding call. Temperature is not set.
- **Inputs:** audio = 16 kHz mono 16-bit WAV, base64 `inlineData`; images = JPEG resized on the client to ≤ 1280 px (quality 0.85), or data URLs from canvas/webcam.
- **Logging:** every call writes `aiCalls { name, latencyMs, ok, error, createdAt }` (error notes which models failed before success). Logging failures never break a request.
- **Fallbacks:** each call returns a safe fallback or the route returns `code: "ai_fallback"` so the UI shows a manual path.
- No key → the call logs "GEMINI_API_KEY not configured" and falls back.

### 7.2 The 17 calls

| # | Function | Input | Output schema (all fields required) | Fallback |
|---|---|---|---|---|
| 1 | `parseTripWithGemini` | text or audio, station, direction hint, onTrain, womenOnly | `destination_name, locality, lat, lng, direction(enum from_station/to_station), ready_at, flex_minutes(int), luggage(enum none/small/large), preferences[], language(enum Marathi/Hindi/English), confirmation_text` | 502 `ai_fallback` + station presets → destination picker |
| 2 | `locateWithMapsGemini` (opt.) | destination name, station | JSON in text: `place_name, address, lat, lng` (tool `googleMaps`, `retrievalConfig.latLng` = station; no responseSchema) | Keep parseTrip/gazetteer position |
| 3 | `reviewPoolWithGemini` | candidate members: name, destination, luggage, preferences, detourRatio, savingPct | `approved(bool), reason, rider_messages[]` | Approve: "Approved via deterministic fallback after passing all distance and fare checks." |
| 4 | `verifyPlateWithGemini` | plate photo, expected plate | `plate_read, matches(bool), confidence(number), message`; code normalises (strip spaces/dashes, upper-case) and also matches exactly | Rider types the plate |
| 5 | `readMeterWithGemini` | meter photo | `fare_rupees(number), readable(bool), notes` | Rider types the fare |
| 6 | `explainSplitWithGemini` | members: requestId, firstName, language, rideKm, soloFare, share, savingPct; total | `explanations[{requestId, line}]` | "Meter ₹T: your share is ₹S vs ₹F solo (you save P%)." |
| 7 | `speakWithGeminiTTS` | text (≤ 400 chars), voice (default "Kore"), language | `responseModalities: ["AUDIO"]`, `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`; returns raw 16-bit PCM 24 kHz mono → wrapped in a 44-byte WAV header (unless already WAV) | 502 `ai_fallback`; text stays on screen |
| 8 | `assessSpaceWithGemini` | space photo, station name | `two_wheeler_slots(int), car_slots(int), covered, gated, security_notes, concerns[], listing_title, listing_text, price_2w_hr, price_car_hr` | Manual listing form |
| 9 | `parseParkingQueryWithGemini` | text or audio, station name | `station, vehicle(enum two_wheeler/car), from(HH:mm), to(HH:mm), days[], needs_covered(bool), language(enum)` | Search form |
| 10 | `checkinPhotoWithGemini` | parked-vehicle photo | `plate_read, vehicle_type, colour, visible_damage[], summary` | "Photo saved as check-in proof (AI inspection skipped)." |
| 11 | `crowdSnapshotWithGemini` | auto-stand photo, station name | `people_waiting_min(int), people_waiting_max(int), autos_present(int), demand_level(enum low/medium/high), notes` | Operator sets demand manually |
| 12 | `askStationWithGemini` | question + last 50 decisions (id, poolId, kind, riders, reason, numbers, IST time) | `answer, cited_pool_ids[]` | "Couldn't answer via Gemini right now. Inspect the raw decision log rows below." |
| 13 | `recommendParkingWithGemini` | request, station, vehicle, language, options (id, title, walk_m, rate_per_hr, likely_free, total_slots, status, confidence, basis, covered, gated, official_lot) | `space_id(enum of the option ids), reason, tradeoff`; rejected if the id isn't an option | No recommendation card |
| 14 | `generateStationReportWithGemini` | station, stats, ≤ 30 decisions | free text (4 bullets) | Plain JSON summary line |
| 15 | `analyzePlatformFrameWithGemini` | platform frame, station | `people_count(int), beyond_line(int), on_track(int), train_present(bool), train_confidence(number), object_on_track, fall, overcrowded, description` | 502 `ai_fallback` (frame skipped) |
| 16 | `answerSafetyQuestionWithGemini` | question, station, safety context (§6.14) | `answer, cited[]` | 502 "Gemini couldn't answer right now; try again." |
| 17 | `writeSafetyReportWithGemini` | station, safety context | Markdown text | 502 "Gemini couldn't write the report right now; try again." |
| 18 | `analyzeGateFrameWithGemini` | gate frame, station | `people_exiting(int), people_entering(int), people_waiting_for_autos(int), autos_visible(int), description` | 502 `ai_fallback` (frame skipped) |

(#2 is optional and off by default, so 17 calls are active.)

**Post-processing of parseTrip:** language normalised (contains "marathi"/"मराठी" → Marathi, "hindi"/"हिंदी" → Hindi, else English); direction = to_station if Gemini or the hint says so; `flex_minutes` clamped 3–30 (default 10); preferences forced to an array; "women-only" added when the toggle is on. `ready_at` "HH:mm" → today in server time (tomorrow if > 12 h in the past; clamped to ≥ now); ISO parsed; otherwise now (+6 min on the train).

### 7.3 Prompts (use verbatim)

**parseTrip:** "You help Pune Metro commuters. Extract the trip from this message, which may be Marathi, Hindi, English or mixed. Station: {name} ({lat}, {lng}). Now: {HH:mm} IST. Direction hint: {from_station|to_station}. [If on train:] The rider indicated they are still on the train; estimate ready_at when they reach the station (e.g. +5 to +10 minutes from now). [If women-only:] Include "women-only" in preferences. Give approximate coordinates (lat, lng) for the destination in Pune. Put stated needs (large luggage, women-only, elderly, wheelchair) in preferences. Write confirmation_text in the rider's language. Rider message: "{text}" | Listen to the attached audio message."

**locateWithMaps:** "Find the exact Pune location for "{destination}" near {station} Metro Station. Return ONLY a JSON object with keys: place_name, address, lat, lng."

**reviewPool:** "These riders passed the distance and fare checks for one shared auto. Check what each said they need. Reject only if a need cannot be met in this pool (e.g. three riders with large luggage, a women-only request with a male co-rider). Give a one-sentence reason.\n\nCandidate:\n{JSON}"

**verifyPlate:** "Read the number plate in this photo. Expected: {plate}. Indian plates look like MH12AB1234. Compare ignoring spaces and dashes."

**readMeter:** "Read the fare in rupees on this auto-rickshaw meter. If unreadable, set readable to false."

**explainSplit:** "Write one friendly short sentence per rider in their language explaining their fair auto fare split (total ₹{total}).\n\n{JSON}"

**speak:** "Speak naturally in {language}: {text}" (or just the text).

**assessSpace:** "This is a private parking space near {station} metro station, Pune. Estimate how many two-wheelers and cars fit, whether it's covered or gated, and any concerns. Write a short, friendly listing. Suggest prices; official metro parking is ₹15 per 2 hours for two-wheelers."

**parseParkingQuery:** "Extract a parking search query near Pune Metro station "{station}". Identify vehicle ("two_wheeler" or "car"), start time "from" (HH:mm 24h), end time "to" (HH:mm 24h), days[], needs_covered boolean, and language. Query: "{text}" | Use the attached audio."

**checkinPhoto:** "Inspect this parked vehicle check-in photo. Read the number plate, identify vehicle type and colour, note any visible damage, and write a concise 1-sentence proof summary."

**crowdSnapshot:** "Analyze this photo of the auto-rickshaw stand outside {station} metro station. Estimate the range of people waiting, count visible autos, set demand_level ("low", "medium", or "high"), and add brief notes."

**askStation:** "Answer the operator's question using only these decision-log rows. Cite pool IDs. If the rows don't contain the answer, say so.\n\nQuestion: {q}\n\nDecision log rows:\n{JSON}"

**stationReport:** "Write a crisp 4-bullet end-of-day operations summary for Maha Metro Station Control at {station} using ONLY these stats and decision logs:\nStats: {JSON}\nDecisions: {JSON}"

**recommendParking:**
```
You help commuters choose parking near {station} metro station in Pune.
Request: "{request or '<vehicle> parking, good value and short walk'}"
Vehicle: {vehicle}. Reply in {language}.

Options (the only facts you may use; "likely_free" is an estimate whose reliability is "confidence" 0-100 and "basis"):
{JSON}

Choose the single best option for this request. In "reason" (max 2 sentences) say why, citing its walk, price and how sure we are it has space.
Never state a spot is definitely free: if confidence is below 60 or status is "unknown", say the availability is uncertain.
In "tradeoff" (1 sentence) name the best alternative and what it trades off.
```

**analyzePlatformFrame:**
```
This is one frame from a platform safety camera at {station} metro station, Pune.
Count what you can actually see:
- people_count: people on the platform.
- beyond_line: people standing between the yellow safety (tactile) line and the platform edge, or leaning over the edge. If no yellow line is visible, count people within about one step of the edge.
- on_track: people on the track bed below the platform.
- train_present: a train is at or entering the platform; train_confidence 0-1.
- object_on_track: a bag, bottle or other object lying on the track.
- fall: someone lying or fallen on the platform.
- overcrowded: the platform near the edge is packed (people pressed toward the edge).
- description: one short factual sentence about the scene.
If the image is not a platform (e.g. a room), report zeros/false and say so in description. Never guess people you cannot see.
```

**answerSafetyQuestion:**
```
You assist the safety operator at {station} metro station, Pune.
Answer the question using ONLY these records (incidents, tasks, action log, live state). All times are already IST clock times; quote them as given.
Cite incident numbers (e.g. INC-20261204-003) for every claim about an incident and list them in "cited". If the records don't answer it, say so plainly. Max 4 sentences.

Records:
{JSON}

Question: {q}
```

**writeSafetyReport:**
```
Write a concise platform safety shift report (Markdown) for {station} metro station, Pune, from ONLY these records. All times are already IST clock times; use them as given.
Sections: "Summary" (2-3 sentences), "Incidents" (a table: number, time, type, severity, status, minutes to acknowledge), "Response" (open tasks, slow acknowledgements over 2 minutes), "Patterns" (repeat locations/times if any), "Recommendations" (max 3 bullets).
Do not invent incidents, people or numbers. If there were no incidents, say so.

Records:
{JSON}
```

**analyzeGateFrame:**
```
This is one frame from a camera over the exit fare gates of {station} metro station, Pune.
Count only what you can see:
- people_exiting: people walking out through or just past the gates, towards the street.
- people_entering: people walking in towards the platforms.
- people_waiting_for_autos: people standing at an auto-rickshaw stand or kerb, if one is in view (else 0).
- autos_visible: auto-rickshaws parked or waiting in view (else 0).
- description: one short factual sentence.
If this is not a station gate or concourse, report zeros and say so. Never guess people you cannot see.
```

**Lesson learned:** give Gemini times as IST clock strings, never epoch numbers; it mis-converts epochs.

---

## 8. Data model (Firebase)

### 8.1 Setup
- Firestore Native mode, `asia-south1`, same project as Cloud Run. Reference project id: `lastmile-pune-f5ie0` (`.firebaserc`).
- Locations: `lat`, `lng` numbers plus `geohash` (geofire-common) on stations and spaces.
- Times: epoch ms numbers (not Timestamps). Document ids auto-generated unless noted.
- Browsers only read (listeners); every write goes through route handlers with the Admin SDK.

### 8.2 Collections

| Collection | Doc id | Fields | Written by |
|---|---|---|---|
| `stations` | station id (e.g. `vanaz`) | `id, name, line, lines[], status, opened?, aliases[]?, lat, lng, geohash` | `ensureSeedData` |
| `meta` | `seed` | `stationsVersion` | `ensureSeedData` |
| `users` | uid | `role, displayName, language, isSimulated` (reserved) | — |
| `drivers` | id or uid | `userId, name, plate, stationId, available` | seed, accept |
| `tripRequests` | auto | `riderId, firstName, stationId, direction, destinationName, locality, lat, lng, directKm, readyAt, flexMinutes, luggage, preferences[], language, confirmationText, status (waiting/pooled/solo/cancelled), poolId, expired?, rawInput, isSimulated, onTrain, createdAt` | trips, spawn, sample, matcher |
| `pools` | auto | `stationId, direction, status (open/booked/in_trip/completed/cancelled), driverId, driverPlate, driverName, routeKm, estFare, meterFare, platePhotoPath, plateVerified, meterPhotoPath, riderIds[], members[] {requestId, riderId, firstName, destinationName, lat, lng, dropOrder, rideKm, directKm, detourRatio, soloFare, share, savingPct, language, explanation}, reviewReason, confirmations, isSimulated, createdAt, bookedAt, updatedAt` | matcher, accept, plate, meter |
| `decisions` | auto | `stationId, poolId, kind (formed/rejected/booked/alert), requestIds[], riderNames[], reason, numbers{}, isSimulated, createdAt` | matcher, accept, crowd |
| `parkingSpaces` | auto / `park-*` / `sim-park-<station>-<i>` | `ownerId, stationId, lat, lng, geohash, address, twoWheelerSlots, carSlots, covered, gated, securityNotes, concerns[], listingTitle, listingText, price2wHr, priceCarHr, photoPath, mapsUrl?, kind? (driveway/society/operator), operator?, usualOccupancy?[24], permissionConfirmed, published, isSimulated, createdAt` | spaces routes, seed, sample |
| `parkingBookings` | auto | `spaceId, stationId, userId, vehicleType, startsAt, endsAt, status (confirmed/checked_in/paid/cancelled), checkinPhotoPath, plateRead, checkinSummary, visibleDamage[], total, isSimulated, createdAt` | bookings routes |
| `parkingReports` | auto | `spaceId, stationId, vehicleType, level (free/filling/full), freeSlots, userId, byOwner, isSimulated, createdAt` | reports route, sample |
| `crowdSnapshots` | auto | `stationId, photoPath, peopleMin, peopleMax, autosPresent, demandLevel, notes, acknowledgedAt, notifyDrivers, isSimulated, createdAt` | crowd, gate, sample |
| `driverAlerts` | auto | `stationId, stationName, lat, lng, demand, expectedRiders10, exitsPerMin, autosWaiting, standQueue, message{English, Hindi, Marathi}, source (demo/camera/upload/manual), createdAt, updatedAt?, expiresAt, isSimulated` | gate-flow |
| `safetyIncidents` | auto | `number, stationId, type, severity, status (open/acknowledged/resolved), title, conditions[], evidence, description, frames, source, firstSeenAt, lastSeenAt, acknowledgedAt, acknowledgedBy, resolvedAt, isSimulated` | safety engine, incident PATCH |
| `safetyTasks` | auto | `stationId, incidentId, incidentNumber, title, done, createdAt, doneAt, isSimulated` | safety engine, task PATCH |
| `safetyActions` | auto | `stationId, kind (incident_opened/incident_escalated/acknowledged/resolved/task_done/question/report/train_forced/memory_cleared/monitoring_started/monitoring_stopped), text, incidentId, by, at, isSimulated` | safety routes |
| `safetyCounters` | `{stationId}-{yyyymmdd}` | `n, stationId, day` | incident numbering transaction |
| `aiCalls` | auto | `name, latencyMs, ok, error, createdAt` | gemini.ts |
| `locks` | station id | `holder, expiresAt, acquiredAt` | matcher |

TypeScript interfaces for these live in `src/lib/types.ts`, `safety.ts` and `gate-flow.ts`; reproduce them exactly (Appendix A).

### 8.3 Composite indexes (`firestore.indexes.json`)

| Collection | Fields |
|---|---|
| tripRequests | stationId ↑, status ↑, readyAt ↑ |
| pools | stationId ↑, status ↑, createdAt ↑ |
| pools | stationId ↑, createdAt ↓ |
| pools | riderIds (array-contains), createdAt ↓ |
| decisions | stationId ↑, createdAt ↓ |
| parkingBookings | spaceId ↑, startsAt ↑ |
| crowdSnapshots | stationId ↑, createdAt ↓ |
| safetyIncidents | stationId ↑, lastSeenAt ↓ |
| safetyTasks | stationId ↑, createdAt ↓ |
| safetyActions | stationId ↑, at ↓ |

New indexes take a few minutes to build; queries return `FAILED_PRECONDITION` until then.

### 8.4 Stations (`metro-stations.ts`)
- 61 stations on three lines; 46 open (Purple 13, Aqua 16, Pink 19). Coordinates from OSM station nodes (3 Dec 2026); status and dates from Wikipedia.
- Row: `[id, name, lines[], lat, lng, status, opened?, aliases?]`. Interchanges listed once under their first line; District Court serves Purple, Aqua and Pink. Shivaji Nagar's Pink platforms are pending (2027).
- Legacy ids kept: `wipro-circle` → Shivaji Chowk Hinjawadi (the default station everywhere), `hinjewadi-phase-2` → Maan Bus Depot, `balewadi-stadium` → Sports Complex Mahalunge.
- `OPEN_STATIONS` (status open) are offered for pooling and parking. `LINE_SEQUENCE` gives running order. Bump `STATIONS_VERSION` (currently `2026-12-03`) when rows change, then re-run `npm run data:bus`.
- The full table of 61 stations is in Appendix B.

### 8.5 Seed (`seed.ts`, idempotent)
- If `stations` is empty or `meta/seed.stationsVersion ≠ STATIONS_VERSION`, upsert all open stations. On a fresh project, also write 3 drivers (`drv-wipro-1` Ramesh Kadam MH12AB1234, `drv-wipro-2` Suresh Pawar MH14CD5678 at wipro-circle; `drv-shivaji-1` Mahesh Shinde MH12EF9012 at shivajinagar) and 5 parking spaces (`park-wipro-1..3`, `park-shivaji-1..2`; Appendix C).
- 8 preset destinations (Blue Ridge Township; Datta Mandir, Wakad; Balewadi High Street; Infosys Circle, Phase 2; FC Road (Fergusson College Gate); Model Colony, Deep Bungalow Chowk; Prabhat Road Lane 5; Kothrud Depot / Paud Road), used as the parse fallback and in search.

### 8.6 Security Rules (`firestore.rules`)
```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() { return request.auth != null; }
    function isOperator() { return isSignedIn() && request.auth.token.operator == true; }
    match /{document=**} { allow write: if false; }
    match /stations/{id}        { allow read: if isSignedIn(); }
    match /users/{uid}          { allow read: if isSignedIn() && (request.auth.uid == uid || isOperator()); }
    match /drivers/{id}         { allow read: if isSignedIn() && (resource.data.userId == request.auth.uid || isOperator()); }
    // resource == null: a deleted doc (e.g. demo reset) reads as "not found" instead of failing the listener
    match /tripRequests/{id}    { allow read: if isSignedIn() && (resource == null || resource.data.riderId == request.auth.uid || isOperator()); }
    match /pools/{id}           { allow read: if isSignedIn() && (resource == null || request.auth.uid in resource.data.riderIds || resource.data.driverId == request.auth.uid || isOperator()); }
    match /decisions/{id}       { allow read: if isOperator(); }
    match /parkingSpaces/{id}   { allow read: if isSignedIn() && (resource.data.published == true || resource.data.ownerId == request.auth.uid || isOperator()); }
    match /parkingBookings/{id} { allow read: if isSignedIn() && (resource.data.userId == request.auth.uid || isOperator()); }
    match /crowdSnapshots/{id}  { allow read: if isOperator(); }
    match /safetyIncidents/{id} { allow read: if isOperator(); }
    match /safetyTasks/{id}     { allow read: if isOperator(); }
    match /safetyActions/{id}   { allow read: if isOperator(); }
    match /aiCalls/{id}         { allow read: if isOperator(); }
    match /locks/{id}           { allow read: if false; }
  }
}
```
`driverAlerts`, `parkingReports`, `safetyCounters` and `meta` have no client read rule (server-only; served through APIs).

**Storage rules:** `/{folder}/{uid}/{fileName}`: no client reads; writes only by that uid, folder in {plates, meters, spaces, checkins, crowd}, < 5 MB, `image/*`. Photos are shown through 1-hour signed URLs from `POST /api/photos/url`, which checks the caller may see that photo.

### 8.7 Live listeners (client)
- Rider: own `tripRequests/{id}` and `pools/{poolId}`. Start listeners only after `ensureSignedIn()`; every listener has an error callback; a missing document shows "This ride request no longer exists" with "Request a new ride".
- Station Control: `pools`, `decisions`, `crowdSnapshots` where `stationId ==` the station, ordered `createdAt desc`, limit 50; on error, retry with back-off.
- Safety: `safetyIncidents` (by `lastSeenAt desc`), `safetyTasks`, `safetyActions` for the station.

### 8.8 Static data files (`public/data/`, committed)

| File | Format | Built by |
|---|---|---|
| `pmpml/routes.geojson` | LineString per route direction (Douglas–Peucker 6 m, 5-dp coords); props `id, sn, from, to, trips` | data:bus |
| `pmpml/stops.geojson` | Point per served stop; props `id, name, routes (comma list), n` | data:bus |
| `pmpml/route-stops.json` | `{ routeId: { sn, to, s: [stopId…] } }` from the longest trip, back-to-back duplicates collapsed (the live feed indexes into `s`) | data:bus |
| `pmpml/timetable.json` | `{ routeId: { sn, first, last, trips, hours[24] } }` | data:bus |
| `pmpml/station-bus.json` | `{ stationId: { stops: [{id, name, m}], routes: [sn…] } }` within 500 m | data:bus |
| `pmpml/meta.json` | feed dates, publisher, source, licence, counts (689 routes, 7,011 stops, 61 stations) | data:bus |
| `osm/places.json` | rows `[name, sub, lat, lng, weight, ...altNames]`, ≈17,948 | data:places |
| `osm/walk.bin`, `osm/drive.bin` | PWG1 binary graphs (§6.7) | data:walk |
| `osm/meta.json` | built date, bbox, count, source, licence | data:places |

---

## 9. API specification

### 9.1 Conventions
- All handlers live under `src/app/api/**/route.ts`, `export const runtime = "nodejs"`.
- **Auth:** the browser signs in anonymously and sends `Authorization: Bearer <Firebase ID token>`; `requireAuth` calls `verifyIdToken` (401 `unauthorized` if missing, empty or invalid). `requireOperator` also needs `operator: true` (403 `forbidden`).
- **Operator login:** `POST /api/ops/login {passcode}` compares with `OPS_PASSCODE` (default `pune-metro-ops`), sets the custom claim `operator: true` on that uid; the client then calls `getIdToken(true)`.
- **Errors:** `{ "error": "message", "code": "snake_case" }` with an HTTP status. Codes: `bad_request` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `no_coordinates` 422, `out_of_area` 422, `too_soon` 429, `location_invalid` 400, `ai_fallback` 502, `live_unavailable` 503, `storage_error` 500.
- `station_id` defaults to `wipro-circle` when omitted.
- Photos: the browser uploads to Storage (`{folder}/{uid}/{ts}-{rand}.jpg`); routes receive `photo_path`, validate it (3 segments, allowed folder) and read it with the Admin SDK.

### 9.2 Routes

| Method & path | Auth | Body / query | Does | FR |
|---|---|---|---|---|
| GET `/api/healthz` | public | — | `{ ok, models: {flash, tts}, geminiKeyLoaded, firestoreReachable, firestoreError? }` | — |
| GET `/api/stations` | user | — | Seeds if needed; `{ stations, presets, totals: {poolsCount, rupeesSaved} }` (from booked/in_trip/completed pools, ≤ 200) | — |
| GET `/api/places?q=` | public | q ≤ 80 chars | Local gazetteer search, 8 hits `{name, sub, kind, lat, lng}` | J2 |
| POST `/api/plan` | public | `{from:{lat,lng,name}, to:{…}, at?}` (`at` epoch s, within −1 h … +7 days, else now) | Journey plan (§6.9); 422 `out_of_area` with `which: from|to` when a point is > 45 km from Pune centre | J3–J7 |
| GET `/api/plan?from=lat,lng&to=lat,lng` | public | — | Same, for links | J3 |
| GET `/api/traffic` | public | — | City speed + active incidents | J6 |
| POST `/api/route` | public | `{points:[{lat,lng}] (2–6, inside Pune)}` | Road route `{km, legKm, legs, onRoads}` | P7, S5 |
| GET `/api/buses/live` | public | — | Live snapshot; 503 when the feed is off/unavailable | J8 |
| GET `/api/buses/station/[id]?window=5–60` | public | — | Stops, routes, arrivals within the window (default 30) | J8 |
| GET `/api/maps/resolve?url=` | public | Google Maps link | Follows Google short links only; `{lat, lng}` | K4 |
| POST `/api/trips` | user | `station_id, text \| audio{mimeType,data} \| manual_destination{name,locality?,lat,lng}, direction, on_train, women_only, first_name, language?` | parseTrip → resolveDestination → (grounding) → road directKm → dedupe → (co-riders) → runMatching. Returns `{request_id, status, pool_id, trip{…}, confirmation_text}`; on AI failure 502 `ai_fallback` with `presets` | P1–P5 |
| GET `/api/trips/[id]` | owner/operator | — | Request status and its pool | P7 |
| POST `/api/match/tick` | user | `station_id` | `runMatching` | P5–P8 |
| POST `/api/pools/[id]/plate` | pool rider/driver | `photo_path \| manual_plate` | verifyPlate vs the driver's plate; stores `plateVerified`, `platePhotoPath` | P11 |
| POST `/api/pools/[id]/meter` | pool rider/driver | `photo_path \| manual_fare` | readMeter (unreadable → 502 `ai_fallback`) → stretches → fair split with meter → explainSplit → pool `completed` | P9 |
| GET `/api/driver/pools?station_id=` | user | — | Up to 20 newest pools that are open/booked (needing or with this driver) | DR1 |
| POST `/api/drivers/[id]/accept` | user | `pool_id, plate?, name?` (`id` may be `me`) | Assigns the driver (409 if another driver has it), pool booked, riders pooled, `booked` decision | DR2 |
| GET `/api/driver/alerts?station_id=` | user | — | Unexpired driver alerts within 3 km, newest per station, with `distanceM` | DR3, G6 |
| POST `/api/speak` | user | `text (≤ 400), voice?, language?` | Gemini TTS → `audio/wav`; 502 `ai_fallback` | P12 |
| POST `/api/photos/url` | user | `path` | 1-hour signed URL if the caller may see it (own folder, pool member, space owner, booking owner, or operator) | all photo FRs |
| POST `/api/parking/spaces` | user | `station_id, lat, lng, maps_url?, address, permission_confirmed, photo_path \| manual{two_wheeler_slots, car_slots, covered, gated, listing_title, listing_text, price_2w_hr, price_car_hr}` | Location check → assessSpace or manual → price clamp → draft listing | K1–K4 |
| PATCH `/api/parking/spaces/[id]` | owner | edited fields, `lat/lng/maps_url`, `published` | Owner edits (location re-checked, prices re-clamped) and publishes | K1, K4 |
| POST `/api/parking/spaces/[id]/reports` | user | `level (free/filling/full), vehicle_type, free_slots?` | Crowd report; owner reports flagged `byOwner`; 429 within 5 min | K8 |
| POST `/api/parking/search` | user | `station_id, text \| audio \| manual_form, vehicle_type, from_time, to_time, needs_covered` | parseParkingQuery → spaces, bookings, reports (last 3 h) → rank top 5 with availability → recommendParking → station demand | K5, K7, K9, K10 |
| POST `/api/parking/bookings` | user | `space_id, vehicle_type, starts_at, ends_at` | Re-check capacity (409 "No free slots remain for this time window"), total, booking `confirmed` | K6 |
| GET `/api/parking/bookings/[id]` | owner/operator | — | Booking + space | K6 |
| PATCH `/api/parking/bookings/[id]` | owner | `status: paid \| cancelled` | Mock UPI pay or cancel | K6 |
| POST `/api/parking/bookings/[id]/checkin` | owner | `photo_path` | checkinPhoto → plate, damage, summary; status `checked_in` | K6 |
| POST `/api/ops/login` | user | `passcode` | Sets the operator claim | S1 |
| GET `/api/ops/summary?station_id=` | operator | — | Lamps `{demandLevel, autosAvailable, openPools, parkingOccupancyPct}`, counters `{poolsToday, rupeesSaved, soloAutosAvoided, waitingCount}`. Demand: the latest crowd snapshot if < 15 min old, else waiting ≥ 6 high, ≥ 2 medium, else low | S2 |
| POST `/api/ops/ask` | operator | `station_id, question` | askStation over the last 50 decisions | S6 |
| POST `/api/ops/crowd` | operator | `station_id, photo_path? \| manual_demand, people_min?, people_max?, autos_present?, is_simulated?` | crowdSnapshot (Gemini or manual), alert decision if high | S7 |
| POST `/api/ops/alerts/[id]/ack` | operator | `notify_drivers` | Acknowledge; optionally notify drivers (5 min cooldown) | S7 |
| POST `/api/ops/report` | operator | `station_id` | End-of-day report | S8 |
| POST `/api/demo/spawn` | operator | `station_id` | 4 scripted riders through the real parseTrip (preset fallback if Gemini fails), then runMatching | D1 |
| POST `/api/demo/sample` | operator | — | `loadSampleData()` (maxDuration 300 s) | D4, D6 |
| POST `/api/demo/reset` | operator | — | Deletes all rows of tripRequests, pools, decisions, crowdSnapshots, safetyIncidents, safetyTasks, safetyActions, safetyCounters, driverAlerts, locks; simulated parkingBookings and parkingReports; simulated parking spaces; re-seeds drivers; clears in-memory safety and gate state. Paginated | D2 |
| POST `/api/safety/observe` | operator | `station_id, source (demo/camera/upload), observation (demo) \| image (data URL), evidence?` | (Gemini vision) → `processObservation` (confirm 3 demo / 2 camera) → `{state, opened, reading?}` | F2–F5 |
| POST `/api/safety/control` | operator | `station_id, action (force_train/clear_memory/start/stop), source?` | Force train 30 s, clear memory, log monitoring start/stop | F4 |
| PATCH `/api/safety/incidents/[id]` | operator | `action: acknowledge \| resolve` | Updates status and times; logs the action | F5 |
| PATCH `/api/safety/tasks/[id]` | operator | `done` | Ticks a task; logs `task_done` | F6 |
| POST `/api/safety/ask` | operator | `station_id, question (≤ 500)` | answerSafetyQuestion; logs `question` | F8 |
| POST `/api/safety/report` | operator | `station_id` | writeSafetyReport (Markdown); logs `report` | F9 |
| POST `/api/gate/observe` | operator | `station_id, source, observation (demo) \| image (data URL)` | (Gemini vision ÷ 2) → `processGateObservation` → `GateState` | G1–G5 |
| POST `/api/gate/notify` | operator | `station_id, simulated?` | Sends a driver alert now from the current state | G5 |

### 9.3 Example: `POST /api/trips`
Request: `{ "station_id": "wipro-circle", "text": "मला वाकडच्या दत्त मंदिराजवळ जायचं आहे", "direction": "from_station", "first_name": "Aarav" }`
Response: `{ "request_id": "…", "status": "waiting", "pool_id": null, "trip": { "destination_name": "Datta Mandir, Wakad", "locality": "Wakad", "lat": 18.5962, "lng": 73.7637, "direction": "from_station", "direct_km": 3.4, "ready_at": "18:15", "flex_minutes": 10, "luggage": "none", "preferences": [], "language": "Marathi" }, "confirmation_text": "…" }`

---

## 10. UI screens

### 10.1 Shell and navigation (`AppShell.tsx`)
- Brand "LastMile.Pune", a station picker (46 open stations grouped by line with line-colour dots, remembered in `localStorage` `lm_station`, broadcast with a `lm_station_change` event), a language switch EN / हिं / मरा (`lm_locale`) and a sound toggle (`lm_sound`).
- Nav (frosted dock on phones): Pool (`/pool`), Park (`/park/find`), List (`/park/list`), Driver (`/driver`), Control (`/control`), Safety (`/safety`, ShieldAlert icon), Gate (`/gate`, DoorOpen icon). Home has view modes: stage cards, map, and network graph.
- UI strings in three languages in `i18n.ts` (`t(locale, key)` with English fallback), Appendix E.

### 10.2 Screens

| Route | Screen | User | Contents | Refresh |
|---|---|---|---|---|
| `/` | Home | All | Planner (From/To search, my location, map pick, itineraries with legs, timing badges, traffic alerts), live bus map (stations, lines, routes, stops, live buses, station catchment 500 m, arrivals), network graph, cards for Pool / Park / List / Control, "Popular stops", savings counter | Live buses 15 s; plan re-run every 60 s while visible; traffic 5 min |
| `/map` | — | — | Redirects to `/` keeping the query | — |
| `/pool` | Where to? | Rider | Mic (16 kHz WAV), text box, first name, From/To station toggle, "I'm still on the train", "Women-only pool", Request; on AI failure the preset destination picker; deep link `?station=&dest=` | — |
| `/pool/[requestId]` | Pool status | Rider | Waiting → matched → booked → completed; co-riders' first names, drop order, share, saving; pool route map with own stop; plate check (photo or typed); meter photo or typed fare; final split with each line; spoken confirmation; solo/keep waiting; expired → "Request again"; gone → "Request a new ride" | Listener + poll 5 s; match tick 30 s |
| `/driver` | Driver console | Driver | Name/plate, pools for the station with riders, drops, km, fare, Accept, spoken briefing; "Riders waiting near you" alerts (Marathi/Hindi/English, Hear it, Show pools) | Pools 5 s; alerts 15 s |
| `/park/list` | List my space | Owner | Map picker (P pin, 500 m circle, current location, paste Google Maps link), distance to station, photo or manual form, slots, covered, gated, permission checkbox, Gemini draft to edit, Publish | — |
| `/park/find` | Find parking | Commuter | Voice/text or form (Two-wheeler/Car, times, Covered only); Gemini pick card; ranked cards with price, walk, covered/gated, "Official lot", availability (likely free, status, confidence, basis, last checked, conflict/stale flags, recent reports), Report Free/Filling/Full, Book, Directions; demand chart (+ table) | — |
| `/park/booking/[id]` | My booking | Commuter | Space, time, total, directions, check-in photo → proof (plate, colour, damage, summary), mock UPI pay ("Simulated"), cancel | — |
| `/control` | Station Control | Operator | Passcode gate; lamps; counters (Pools today, Rupees saved, Solo autos avoided); Demo mode switch, Spawn 4 riders, Match tick, Load sample data, Reset; alarm bar (Acknowledge / Notify drivers); live board; pooling map + "How this pool was made"; decision log; Ask the station (quick questions); Crowd photo; Nearby parking occupancy; End-of-day report | Summary 10 s; listeners |
| `/safety` | Platform safety | Operator | Passcode gate; source (Demo / Webcam / Upload video); simulator with "Stage an event" (cross line, on track, bag on track, fall, crowd surge); "Gemini sees" line; lamps; alarm bar with Acknowledge; incident timeline with evidence, conditions, Acknowledge/Resolve; tasks; action log; force train; Ask about this shift; shift report with Markdown download | Demo frames 1 s; camera 4 s; listeners |
| `/gate` | Exit-gate counter | Operator | Passcode gate; source (Demo / Webcam / Upload); simulator with "Train arrives now"; tiles; per-minute chart (30 min, single series, table view); "How the estimate works"; "What nearby drivers see" preview; "Notify drivers now" | Demo 1 s; camera 4 s |

### 10.3 Design rules
- Mobile: one main action per screen, tap targets ≥ 48 px, body text ≥ 16 px; laptop dashboards use the `wide` shell layout.
- Every Gemini call shows a loading state; the UI never freezes.
- Language follows what the rider spoke; the toggle switches UI text.
- A "Simulated" badge on every demo rider, pool, crowd snapshot, payment, alert and incident.
- Maps: Google logo + copyright when Google tiles are used; "© OpenStreetMap contributors" otherwise.

---

## 11. Non-functional requirements

| ID | Area | Requirement | How it's met |
|---|---|---|---|
| NFR-1 | Performance | Voice request → confirmation ≤ 6 s (p90) | Lite flash model first, 16 kHz audio, 1280 px images |
| NFR-2 | Performance | Pool/dashboard changes visible ≤ 2 s | Firestore listeners |
| NFR-3 | Performance | Matching ≤ 500 ms for 50 waiting riders (excl. Gemini) | Pairs and triples only; cached road distances (~4 ms per route) |
| NFR-4 | Performance | Journey plan ≤ 1 s warm | Cached graph, typed-array Dijkstra (~140 ms) |
| NFR-5 | Reliability | Any Gemini failure never blocks a flow | Model chain, 15 s timeouts, fallbacks (§7) |
| NFR-6 | Reliability | No duplicate requests, alerts or overlapping matching runs | 2-min dedupe, 5-min alert cooldown, transaction lock |
| NFR-7 | Reliability | Live URL up through judging | Cloud Run min 1 instance; `/api/healthz` |
| NFR-8 | Reliability | External feeds failing never break pages | Server-side caches serve the last good copy; `off` switches; static data committed |
| NFR-9 | Security | Gemini key and admin access never reach the browser | Secret Manager; ADC on Cloud Run; no `NEXT_PUBLIC_` prefix on secrets |
| NFR-10 | Security | Operator features protected | Passcode → custom claim; rules and `requireOperator` |
| NFR-11 | Security | Clients can't write to the database | `allow write: if false` |
| NFR-12 | Privacy | Photos private | Private bucket, 1-hour signed URLs, access checks |
| NFR-13 | Privacy | Co-riders see first names only; locations only from the device by POST, never in URLs; place search never leaves the server | Pool views, planner, local gazetteer |
| NFR-14 | Accessibility | Usable without reading | Voice in, spoken out, large buttons |
| NFR-15 | Localisation | Marathi, Hindi, English in, out and on screen | Gemini + TTS + `i18n.ts` |
| NFR-16 | Honesty | Nothing simulated shown as real; no guess shown as a guarantee | Badges; confidence scores; Gemini prompts forbid certainty |
| NFR-17 | Cost | Stay within free tiers / credits | Lite models; TTS ≤ 400 chars; pool-waiting read cached 30 s; sample load ≈ 3k writes (Spark: 20k/day) |
| NFR-18 | Attribution | Credit data sources | OSM ODbL, reclaim.city / BLRTransit, Google branding |

---

## 12. Configuration and environment variables

| Variable | Where | Required | Default / example | Purpose |
|---|---|---|---|---|
| `GEMINI_API_KEY` | server (secret) | yes | — | Gemini |
| `GEMINI_MODEL` | server | no | `gemini-flash-latest` (prod: `gemini-flash-lite-latest`) | Primary model |
| `GEMINI_FALLBACK_MODELS` | server | no | `gemini-flash-lite-latest,gemini-3.5-flash-lite` (prod: `gemini-3.5-flash-lite,gemini-flash-latest`) | Fallback chain |
| `GEMINI_TTS_MODEL` | server | no | `gemini-3.8-flash-tts` | Speech |
| `GEMINI_TTS_FALLBACK_MODELS` | server | no | `gemini-2.5-flash-preview-tts` | Speech fallback |
| `ENABLE_MAPS_GROUNDING` | server | no | unset | `true` enables locateWithMaps |
| `OPS_PASSCODE` | server (secret) | yes | `pune-metro-ops` | Operator login |
| `FIREBASE_STORAGE_BUCKET` | server | no | `<project>.firebasestorage.app` | Admin Storage bucket |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | server, local dev only | dev | one-line JSON of the service-account key | Admin SDK outside Cloud Run (never commit) |
| `GOOGLE_CLOUD_PROJECT` / `GCLOUD_PROJECT` | server | no | — | Project id override |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_STORAGE_BUCKET`, `_APP_ID` | public (build time) | yes | from the Firebase web app config | Client SDK |
| `NEXT_PUBLIC_USE_EMULATORS` | public | no | unset | `true` → Auth 9099, Firestore 8080, Storage 9199 on 127.0.0.1 |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | public | no | empty | Google base map (restrict to domains + Map Tiles API) |
| `LIVE_BUS_FEED_URL` | server | no | reclaim vehicles.json | `off` disables live buses |
| `LIVE_TRAFFIC_BASE_URL` | server | no | `https://maps.reclaim.city/pmpml/live/` | `off` disables traffic |
| `DEMO_CO_RIDERS` | server | no | unset (on) | `false` turns off simulated co-riders |

Files: `.env.example` lists all of them without secrets; `.env.local` (gitignored) holds local values; `.env.production` (committed) holds only `NEXT_PUBLIC_*`.

---

## 13. Build plan for a coding agent (phases with acceptance checks)

Build in this order. Don't start a phase until the previous phase's checks pass.

**Phase 0 — Scaffold (30 min)**
- `npx create-next-app` (TypeScript, Tailwind, App Router, `src/`), add the packages in §4.3, `@/*` path alias, `next.config.ts` with `output: "standalone"`, `outputFileTracingRoot`, `images.unoptimized`. Tailwind brand colours (§4.4), `globals.css` tokens, `layout.tsx` metadata.
- `config.ts`, `types.ts`, `geo.ts`, `fare.ts`, `i18n.ts` exactly as specified.
- ✅ `npm run typecheck` passes; the fare worked example (§6.4) passes as a unit test.

**Phase 1 — Firebase and auth**
- Firebase project (Firestore asia-south1, Anonymous auth). `firebase-admin.ts` (service-account JSON locally, ADC on Cloud Run), `firebase-client.ts` (`ensureSignedIn`, `getAuthHeaders`, emulator hook), `auth.ts`, `storage.ts`, `media.ts`.
- `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `firebase.json`; `firebase deploy --only firestore,storage`.
- `metro-stations.ts` (Appendix B), `seed.ts`, `/api/healthz`, `/api/stations`, `/api/ops/login`.
- ✅ `/api/healthz` shows `firestoreReachable: true`; stations seeded; the operator claim works.

**Phase 2 — Gemini layer**
- `gemini.ts` with the model chain, timeouts, `aiCalls` logging and all calls/prompts/schemas in §7. `/api/speak`.
- ✅ parseTrip on the 4 demo sentences returns valid JSON; TTS returns playable WAV; a forced failure (bad model name) falls through the chain.

**Phase 3 — Street graphs, routing and places**
- `scripts/build-walk-graph.ts`, `scripts/build-places.ts`, `walk.ts`, `road-route.ts`, `places.ts`, `/api/places`, `/api/route`.
- ✅ walk tests (streets vs straight line, same-street, far from streets → null); an auto route follows roads; "JM Road" and "Kothrud" are found.

**Phase 4 — Pool (core demo)**
- `matching.ts`, `matching-runner.ts`, `/api/trips`, `/api/trips/[id]`, `/api/match/tick`, `/api/pools/[id]/plate`, `/api/pools/[id]/meter`, `/api/demo/spawn`, `/api/demo/reset`; pages `/pool`, `/pool/[requestId]` with `PoolMap`.
- ✅ Spawn 4 riders at Shivaji Chowk Hinjawadi → Aarav, Bhavna and Chetan form one pool and Deepa is rejected for heading, with numbers in `decisions`; the next tick books it; the meter split adds up to the meter fare and everyone saves ≥ 15%; reset clears everything.

**Phase 5 — Driver and Station Control**
- `/api/driver/pools`, `/api/drivers/[id]/accept`, `/api/ops/summary`, `/api/ops/ask`, `/api/ops/crowd`, `/api/ops/alerts/[id]/ack`, `/api/ops/report`; pages `/driver`, `/control` with `PoolMap` + `PoolExplainer`; `demo-data.ts` + `/api/demo/sample`.
- ✅ The driver accepts a pool (a second accept gets 409); "Why was the last rider rejected?" cites a pool id; sample data gives every open station ≥ 10 riders and pools in every state.

**Phase 6 — Park**
- `parking.ts`, `parking-availability.ts`, `maps-links.ts`, all parking routes, `/api/maps/resolve`, `/api/photos/url`; `ParkingSpotPicker`, `ParkingAvailability`, `ParkingDemandChart`; pages `/park/list`, `/park/find`, `/park/booking/[id]`; sample parking.
- ✅ A pin 600 m away is refused on client and server; "Bike parking near the station, 8 to 7, weekdays" returns ranked spaces within 500 m with confidence and a Gemini pick naming one of them; a second report within 5 min gets 429; booking a full space gets 409.

**Phase 7 — Journey planner and buses**
- `scripts/build-bus-data.ts`, `buses.ts`, `traffic.ts`, `planner.ts`, `/api/plan`, `/api/traffic`, `/api/buses/*`; `base-map.ts`, `BusMap`, `JourneyPanel`, `NetworkGraph`; home page.
- ✅ Hinjawadi → Vanaz plan has connected legs; station-to-station on one line rides the metro; at 23:30 a warning appears; walk legs follow streets; live buses appear when the feed is up.

**Phase 8 — Safety console**
- `safety.ts`, `safety-context.ts`, `/api/safety/*`, `PlatformSim`, `/safety`.
- ✅ "Cross line" opens `INC-…-001` (high) after 3 frames; adding a train escalates it to critical (no new incident); a person on the track is critical; tasks appear; ask/report cite incident numbers.

**Phase 9 — Gate counter**
- `gate-flow.ts`, `/api/gate/*`, `/api/driver/alerts`, `GateSim`, `DriverDemandAlerts`, `/gate`; add alerts to `/driver`.
- ✅ "Train arrives now" with 0 autos turns demand HIGH and writes one driver alert; its numbers refresh within 30 s; `/driver` at a station within 3 km shows "<Station> · N km away".

**Phase 10 — Polish and deploy**
- Language switch, Simulated badges, loading states, Google base map (optional key), README, Dockerfile, Cloud Run deploy (§14).
- ✅ All 28 unit tests pass; incognito on a phone loads every screen from the Cloud Run URL; `/api/healthz` is green.

---

## 14. Deployment

### 14.1 Build configuration
- `next.config.ts`: `output: "standalone"`. `package.json`: `build` then `postbuild` copies `.next/static` and `public` into `.next/standalone`; `start` = `PORT=8080 HOSTNAME=0.0.0.0 node .next/standalone/server.js`.
- Dockerfile: multi-stage on `node:22-slim` (deps → builder → runner as non-root `nextjs`), copies `public`, `.next/standalone`, `.next/static`; `ENV PORT=8080 HOSTNAME=0.0.0.0`; `CMD ["node","server.js"]`. `public/data` (≈20 MB) ships in the image.
- `.dockerignore`: node_modules, .next, .git, .env*.local, logs.

### 14.2 Google Cloud setup (once)
- APIs: Cloud Run, Cloud Build, Artifact Registry, Secret Manager (+ Map Tiles API if using Google maps).
- Secrets: `gemini-api-key`, `ops-passcode`. Runtime service account roles: Cloud Datastore User, Storage Object Admin, Firebase Authentication Admin, Service Account Token Creator on itself (signed URLs), Secret Manager Secret Accessor on both secrets.
- Firebase: Firestore (Native, asia-south1), Anonymous auth on, web app registered, Storage (Blaze) if photos are needed.

### 14.3 Deploy
```bash
firebase deploy --only firestore,storage
gcloud run deploy lastmile-pune --source . --region asia-south1 \
  --allow-unauthenticated --min-instances 1 --max-instances 1 --memory 1Gi \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest,OPS_PASSCODE=ops-passcode:latest \
  --set-env-vars GEMINI_MODEL=gemini-flash-lite-latest,GEMINI_FALLBACK_MODELS=gemini-3.5-flash-lite,gemini-flash-latest,GEMINI_TTS_MODEL=gemini-3.8-flash-tts,FIREBASE_STORAGE_BUCKET=<project-id>.firebasestorage.app
```
(Quote or escape the comma-separated fallback list, or set it in the console. Older projects use `<project-id>.appspot.com`.) Keep `max-instances` low: the safety and gate engines keep per-station state in memory, so a single instance gives consistent results.

### 14.4 Local development
```bash
cp .env.example .env.local     # fill Firebase config, GEMINI_API_KEY, FIREBASE_SERVICE_ACCOUNT_JSON
npm install
npm run data:bus               # optional: data is committed
npm test && npm run typecheck
npm run dev                    # http://localhost:3000
```
Offline: `firebase emulators:start` and `NEXT_PUBLIC_USE_EMULATORS=true`; only Gemini needs a network.
Gotchas: never run `npm run build` while `npm run dev` is running (it clobbers `.next`, and dev returns 500). If the dev server serves a stale module after edits, stop it, `rm -rf .next` and restart.

---

## 15. Testing

### 15.1 Unit tests (`npm test`, 28 passing)
- **algorithms:** heading and gap wrap around 360°; the SRS worked example (A+B pool, C rejected at 1.39×); the fair split gives the leftover rupee to the last rider and respects the meter; the parking radius.
- **walk:** walks along streets; same street walks straight; far from any street → no snap; auto routes follow Pune's roads (drive.bin).
- **traffic:** istHour; segmentSpeed prefers live with enough samples; citySpeed; activeIncidents (point and line share a key).
- **places:** norm folds road words; finds areas; metro stations come from our own list.
- **planner:** Hinjawadi → Vanaz connected legs; station to station rides the metro; warns when transit isn't running.
- **parking-location:** coordinates from Google Maps links and text; must be within 500 m.
- **parking-availability:** no reports → usual pattern; fresh agreeing reports → high confidence; old reports → stale, low; free + full within 30 min → conflict; station demand weights by size.
- **safety-rules:** past the line is high without a train and critical with one; a person on the track is always critical; a clear platform is clear.
- **gate-demand:** demand compares expected riders with room in the autos waiting.

### 15.2 End-to-end acceptance (on the live URL)
1. Marathi voice request at a demo station → parsed trip + spoken Marathi confirmation ≤ 6 s.
2. Spawn 4 riders → 3 pool, 1 rejected; the decision log shows numbers; the next tick books.
3. Meter photo → shares add up to the meter fare; every rider saves ≥ 15%.
4. Plate photo: the booked plate passes, a different plate fails.
5. Driveway photo → draft listing priced inside the clamp band; a pin outside 500 m is refused.
6. Parking query → ranked results with confidence + Gemini pick; a crowd report changes the confidence.
7. "Why was the last rider rejected?" → an answer citing a pool id.
8. Journey plan with live buses; walk legs along streets.
9. Safety demo: staged events produce numbered incidents, escalation and tasks; the report downloads.
10. Gate demo: a train burst alerts drivers; `/driver` nearby shows it in Marathi with "Hear it".
11. A Gemini call forced to fail → the manual path appears, nothing crashes.
12. Incognito on a phone: every screen loads. Reset clears all demo data.

Visual checks: use Playwright with Chromium (`--use-gl=swiftshader`); MapLibre doesn't render in hidden/background browser tabs (no requestAnimationFrame).

---

## 16. Risks, limitations and future scope

### 16.1 Known limitations
- Camera counts are estimates from snapshots every 4 s (gate counts ÷ 2); Gemini refuses or zeros cartoon/non-station images. Real deployments need proper people-counting or video tracking.
- The 15% auto share is a guess; tune per station.
- Per-station safety and gate state lives in one server's memory; a restart clears it, and more instances would split it.
- One-way streets aren't modelled in the drive graph. PMPML's GTFS has almost no departures after ~13:00, so later bus legs use frequency estimates. There's no public metro timetable, so headways are estimated.
- The live bus, speed and incident feeds are community re-publications; get the publisher's agreement before production use.
- Photo features need Firebase Storage (Blaze plan). Google base maps need a Map Tiles key with billing.
- Driver alerts appear only while `/driver` is open (no push notifications).
- Each sample-data load is ≈ 3,000 writes against the Spark plan's 20k/day.

### 16.2 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Gemini overloaded (503/429) | Medium | High | Model chain with lite models first; fallbacks |
| Gemini mis-places a destination | Medium | Medium | Gazetteer pinning; optional Maps grounding |
| Gemini misreads a meter/plate | Medium | Medium | Manual entry fallback |
| Feed outage (buses, traffic) | Medium | Low | Cached last good copy; `off` switch; static timetable |
| Overpass unavailable during a rebuild | High | Low | Data committed; scripts accept cached responses |
| Firestore free-tier limits | Medium | Medium | Cached reads, batched writes, reset between demos |
| Missing composite index | Low | High | Deploy indexes early; wait for them to build |
| Live URL breaks during judging | Low | High | min-instances 1; healthz; no redeploys near the deadline |

### 16.3 Future scope
UPI payments and driver payouts; verified driver/owner identity; partnership with Maha-Metro, the RTO and auto unions (designated pool bays); live auto GPS with pickup ETAs and route-deviation alerts; FCM push alerts to drivers; real CCTV integration with on-prem counting; Gemini Live voice conversations; routine learning ("2 people from your office leave at 6:20, join?"); a commute agent planning park + metro + pool from one sentence; one-way-aware routing; per-station auto-share calibration.

---

## Appendix A — Core TypeScript types (`src/lib/types.ts`)

```ts
export type Language = "English" | "Hindi" | "Marathi";
export type UiLocale = "en" | "hi" | "mr";
export type TripDirection = "from_station" | "to_station";
export type TripStatus = "waiting" | "pooled" | "solo" | "cancelled";
export type PoolStatus = "open" | "booked" | "in_trip" | "completed" | "cancelled";
export type DecisionKind = "formed" | "rejected" | "booked" | "alert";
export type VehicleType = "two_wheeler" | "car";
export type DemandLevel = "low" | "medium" | "high";
export type MetroLine = "Pink" | "Purple" | "Aqua";
export type StationStatus = "open" | "under_construction";
export type ParkingKind = "driveway" | "society" | "operator";
export type ReportLevel = "free" | "filling" | "full";

export interface LatLng { lat: number; lng: number }
export interface Station extends LatLng { id: string; name: string; line: MetroLine; lines?: MetroLine[]; status?: StationStatus; opened?: string; aliases?: string[]; geohash: string }
export interface Driver { id: string; userId: string; name: string; plate: string; stationId: string; available: boolean }
export interface TripRequest { id: string; riderId: string; firstName: string; stationId: string; direction: TripDirection; destinationName: string; locality?: string; lat: number; lng: number; directKm: number; readyAt: number; flexMinutes: number; luggage: "none" | "small" | "large"; preferences: string[]; language: Language; confirmationText: string; status: TripStatus; poolId?: string | null; expired?: boolean; rawInput: string; isSimulated: boolean; onTrain?: boolean; createdAt: number }
export interface PoolMember { requestId: string; riderId: string; firstName: string; destinationName: string; lat: number; lng: number; dropOrder: number; rideKm: number; directKm: number; detourRatio: number; soloFare: number; share: number; savingPct: number; language: Language; explanation: string }
export interface Pool { id: string; stationId: string; direction: TripDirection; status: PoolStatus; driverId: string | null; driverPlate?: string | null; driverName?: string | null; routeKm: number; estFare: number; meterFare: number | null; platePhotoPath: string | null; plateVerified: boolean | null; meterPhotoPath: string | null; riderIds: string[]; members: PoolMember[]; reviewReason: string; confirmations: number; isSimulated: boolean; createdAt: number; bookedAt: number | null; updatedAt: number }
export interface DecisionLog { id: string; stationId: string; poolId: string | null; kind: DecisionKind; requestIds: string[]; riderNames: string[]; reason: string; numbers: Record<string, number | string | boolean>; isSimulated: boolean; createdAt: number }
export interface ParkingSpace extends LatLng { id: string; ownerId: string; stationId: string; geohash: string; address: string; twoWheelerSlots: number; carSlots: number; covered: boolean; gated: boolean; securityNotes: string; concerns: string[]; listingTitle: string; listingText: string; price2wHr: number; priceCarHr: number; photoPath: string | null; mapsUrl?: string; kind?: ParkingKind; operator?: string; usualOccupancy?: number[]; permissionConfirmed: boolean; published: boolean; isSimulated: boolean; createdAt: number }
export interface ParkingBooking { id: string; spaceId: string; stationId: string; userId: string; vehicleType: VehicleType; startsAt: number; endsAt: number; status: "confirmed" | "checked_in" | "paid" | "cancelled"; checkinPhotoPath: string | null; plateRead: string | null; checkinSummary: string | null; visibleDamage: string[]; total: number; isSimulated: boolean; createdAt: number }
export interface CrowdSnapshot { id: string; stationId: string; photoPath: string | null; peopleMin: number; peopleMax: number; autosPresent: number; demandLevel: DemandLevel; notes: string; acknowledgedAt: number | null; notifyDrivers: boolean; isSimulated: boolean; createdAt: number }
export interface ParkingReport { id: string; spaceId: string; stationId: string; vehicleType: VehicleType; level: ReportLevel; freeSlots: number | null; userId: string; byOwner: boolean; isSimulated: boolean; createdAt: number }
```
Safety types (`SafetyIncident`, `SafetyTask`, `SafetyAction`, `Observation`, `LiveState`) and gate types (`GateObservation`, `GateState`, `DriverAlert`) are specified field by field in §6.14, §6.15 and §8.2.

## Appendix B — Pune Metro stations (61; ✔ = open, offered in the app)

| Line | Stations in running order (id · name · lat, lng · opened) |
|---|---|
| **Purple** (Line 1) | bhakti-shakti Bhakti Shakti 18.66256,73.77457 (UC) · nigdi Nigdi 18.6584,73.7784 (UC) · akurdi Akurdi 18.65116,73.78475 (UC) · chinchwad Chinchwad 18.63917,73.79493 (UC) · ✔ pcmc PCMC 18.62932,73.80329 (2022-03-06; Pimpri) · ✔ sant-tukaram-nagar 18.61452,73.81575 (2022-03-06) · ✔ nashik-phata 18.6093,73.8201 (2022-03-06; Bhosari) · ✔ kasarwadi 18.59962,73.82726 (2022-03-06) · ✔ phugewadi 18.59111,73.83115 (2022-03-06) · ✔ dapodi 18.58376,73.83377 (2023-08-01) · ✔ bopodi 18.56966,73.8381 (2023-08-01) · ✔ khadki 18.56226,73.84208 (2025-06-21) · range-hills 18.55029,73.84581 (UC) · ✔ shivajinagar Shivaji Nagar 18.53217,73.84966 (2023-08-01) · ✔ district-court District Court 18.52679,73.8569 (2023-08-01; Purple+Aqua+Pink; Civil Court) · ✔ kasba-peth 18.52137,73.85962 (2024-09-29) · ✔ mandai Mahatma Phule Mandai 18.5129,73.85701 (2024-09-29) · ✔ swargate 18.49975,73.85746 (2024-09-29) · market-yard 18.48779,73.85752 (UC) · bibwewadi 18.47523,73.85625 (UC) · padmavati 18.46101,73.8581 (UC) · balaji-nagar 18.45323,73.85838 (UC) · katraj 18.44657,73.85901 (UC) |
| **Aqua** (Line 2) | chandani-chowk 18.50764,73.7867 (UC) · kothrud-bus-depot 18.50813,73.79295 (UC) · ✔ vanaz Vanaz 18.50719,73.80519 (2022-03-06) · ✔ anand-nagar 18.50957,73.81407 (2022-03-06) · ✔ paud-phata 18.50888,73.82214 (2022-03-06; Ideal Colony) · ✔ sndt-college 18.50736,73.82878 (2022-03-06; Nal Stop) · ✔ garware-college 18.51199,73.83805 (2022-03-06) · ✔ deccan-gymkhana 18.51645,73.84445 (2023-08-01; Deccan) · ✔ sambhaji-udyan Chhatrapati Sambhaji Udyan 18.52008,73.84738 (2023-08-01) · ✔ pmc PMC 18.52274,73.85335 (2023-08-01) · [District Court] · ✔ rto-pune 18.53007,73.8651 (2023-08-01) · ✔ pune-railway-station 18.52976,73.87241 (2023-08-01; Pune Junction) · ✔ ruby-hall-clinic 18.53272,73.87775 (2023-08-01) · ✔ bund-garden 18.54059,73.88344 (2024-03-06) · ✔ yerwada 18.5453,73.88662 (2024-08-21) · ✔ kalyani-nagar 18.54448,73.9057 (2024-03-06) · ✔ ramwadi 18.55703,73.90856 (2024-03-06) |
| **Pink** (Line 3) | ✔ maan Maan 18.57921,73.68802 (2026-11-04; Megapolis Circle) · ✔ maan-midc-circle Maan MIDC Circle Phase-II 18.58402,73.69482 · ✔ hinjewadi-phase-2 Maan Bus Depot 18.5881,73.7029 · ✔ hinjawadi-ph2-circle-2 Hinjawadi Phase-II Circle-II 18.5942,73.70922 · ✔ hinjawadi-ph2-circle-1 Hinjawadi Phase-II Circle-I 18.59659,73.71716 · ✔ padmabhushan-chowk 18.59449,73.72783 · ✔ wipro-circle Shivaji Chowk Hinjawadi 18.59239,73.73736 (default station; Wipro Circle) · ✔ hinjawadi-phase-1 18.59097,73.7463 · ✔ wakad-chowk 18.5903,73.75756 · ✔ balewadi-stadium Sports Complex Mahalunge 18.57971,73.76154 · ✔ mitcon-balewadi 18.57503,73.76606 · ✔ rk-laxman-museum R K Laxman Museum Balewadi 18.57434,73.77185 · ✔ balewadi-high-street 18.57051,73.77484 (2026-11-25) · balewadi-phata 18.56419,73.77977 (UC) · baner-gaon 18.5592,73.7906 (UC, 2027) · ✔ baner-pashan-link-road 18.55496,73.79767 · ✔ aundh 18.55031,73.80826 · ✔ sakal-nagar 18.54633,73.81967 · ✔ sppu Savitribai Phule Pune University 18.54235,73.82717 · bhosale-nagar-rbi 18.53637,73.83669 (UC, 2027) · ✔ agriculture-college 18.53301,73.84149 · [District Court]. Pink stations without a date opened 2026-11-04 |

The authoritative list with all aliases is `src/lib/metro-stations.ts`; copy it as-is.

## Appendix C — Seed parking spaces

| id | Station | Lat, lng | 2W / car | Covered / gated | ₹/hr 2W / car | Title |
|---|---|---|---|---|---|---|
| park-wipro-1 | wipro-circle | 18.5924, 73.7399 | 4 / 1 | ✔ / ✔ | 8 / 25 | Covered Gated Driveway — 2 min walk to Wipro Circle |
| park-wipro-2 | wipro-circle | 18.5898, 73.7408 | 6 / 0 | ✘ / ✔ | 6 / 20 | Shop-Front Two-Wheeler Bay — 260m from Metro |
| park-wipro-3 | wipro-circle | 18.5936, 73.7365 | 3 / 1 | ✔ / ✔ | 10 / 30 | Stilt Covered Slot — Pinnacle Residency (360m) |
| park-shivaji-1 | shivajinagar | 18.5335, 73.8501 | 5 / 1 | ✔ / ✔ | 9 / 28 | Gated Courtyard near Shivajinagar Interchange (190m) |
| park-shivaji-2 | shivajinagar | 18.5306, 73.8489 | 8 / 0 | ✘ / ✘ | 5 / 18 | Budget Two-Wheeler Stand — 340m Walk |

Sample parking (per open station, ids `sim-park-<station>-<i>`): a Maha-Metro pay-and-park lot (`kind: operator`), two driveways and a society basement, placed within 500 m on different bearings. Hourly usage patterns (share taken, IST hours 0–23) start from these bases, +0.08 in daytime (07–19 h) at busy stations (district-court, pune-railway-station, shivajinagar, swargate, pcmc, wipro-circle, hinjawadi-phase-1, kalyani-nagar, ruby-hall-clinic, deccan-gymkhana, pmc, nashik-phata) or −0.06 elsewhere, ±0.04 noise, clamped 0.02–0.99:
- operator: 0.08 0.06 0.05 0.05 0.06 0.12 0.30 0.55 0.78 0.90 0.93 0.92 0.88 0.86 0.85 0.84 0.80 0.72 0.55 0.38 0.26 0.18 0.12 0.10
- driveway: 0.35 0.35 0.35 0.35 0.35 0.36 0.42 0.58 0.72 0.80 0.82 0.80 0.76 0.74 0.73 0.72 0.70 0.66 0.55 0.45 0.40 0.38 0.36 0.35
- society: 0.20 0.20 0.20 0.20 0.20 0.22 0.30 0.45 0.60 0.68 0.70 0.68 0.64 0.62 0.60 0.60 0.58 0.52 0.42 0.32 0.26 0.24 0.22 0.20

## Appendix D — Gazetteer build (`scripts/build-places.ts`)
- Overpass queries (bbox as §6.7, `out center tags qt`, timeout 180 s, 15 retries): **place** (`place`, railway station/halt, aerodrome/terminal), **roads** (named motorway…living_street), **poi** (amenity, tourism, historic, leisure, healthcare, shop mall/supermarket/department_store), **areas** (named buildings, residential/commercial/industrial/retail landuse, offices). Accepts a cache directory argument.
- Weights: city 3, town 2.8, suburb 2.7, neighbourhood 2.4, village 2.2, locality 2.1, square ("Chowk") 2, hamlet 1.6, other places 1.5; airport 2.8; railway station 2.6 (metro stations skipped; they come from our list); road 1.5 (+ up to 0.4 for long multi-way roads, max 2); big amenities (hospital, college, university, bus station, town hall, courthouse, marketplace, cinema, theatre, place of worship) 1.9, other amenities 1.15 (street furniture skipped); mall 2, other shops 1.3; tourism attraction/museum/hotel 1.8, else 1.2; historic 1.8; park/stadium/garden 1.6, other leisure 1.1; healthcare 1.3; office 1.3 ("IT office"); landuse 1.3 ("Housing" for residential); buildings 1.15.
- Names: English name when the main one is Devanagari; alternates from `name, name:en, name:mr, official_name, short_name, loc_name, old_name, alt_name`. Duplicates merge within 300 m (roads 1.5 km, keeping a running centre). Localities missing a place node are placed at the median of addresses naming them. Subtitle "Kind · Locality".
- Nicknames: JM Road / Jangli Maharaj Road → Jangli Maharaj Path; Kelkar Road / NC Kelkar Road → Narsimha Chintaman Kelkar Marg; SB Road / Senapati Bapat Road → Senapati Bapat Marg; MG Road → Mahatma Gandhi Marg; Tilak Road → Lokmanya Tilak Marg; Pune Station / Pune Railway Station → Pune Junction; Pune University / SPPU → Savitribai Phule Pune University; Lohegaon Airport → Pune International Airport; Dagdusheth Ganpati → Shreemant Dagdusheth Halwai Ganpati Mandir; Shaniwarwada → Shaniwar Wada.

## Appendix E — UI string keys (`i18n.ts`)
`brand, tagline, selectStation, poolAuto, poolAutoSub, parkNearMetro, parkNearMetroSub, driverView, stationControl, liveMap, listSpace, findParking, whereTo, tapMic, stopRecording, orTypeDest, stillOnTrain, womenOnly, fromStation, toStation, findPool, loadingGemini, simulated, savedCounter, poolsFormed, waiting, matched, booked, completed, bookSolo, keepWaiting, checkPlate, snapMeter`, each in English, Hindi and Marathi. Examples: poolAuto = "Pool an auto" / "ऑटो पूल करें" / "ऑटो पूल करा"; stillOnTrain = "I'm still on the train" / "मैं अभी ट्रेन में हूँ" / "मी अजून ट्रेनमध्ये आहे"; tagline = "Pool an auto or park within 500 m of any Pune Metro station."

## Appendix F — Demo scenario sentences (`DEMO_SPAWN_SENTENCES`)

| Rider | Language | Sentence | Fallback destination |
|---|---|---|---|
| Aarav | Marathi | मला वाकडच्या दत्त मंदिराजवळ जायचं आहे | Datta Mandir, Wakad (18.5962, 73.7637) |
| Bhavna | Hindi | मुझे कस्पटे वस्ती जाना है, एक छोटा बैग है | Kaspate Vasti, Wakad (18.59302, 73.77287), small luggage |
| Chetan | English | Need an auto to Jagtap Dairy, I am still on the train | Jagtap Dairy, Pimple Saudagar (18.59448, 73.78374), on train |
| Deepa | English | Drop me at Blue Ridge, Hinjewadi Phase 1 | Blue Ridge Township (18.57825, 73.73746) — heads south, rejected |

## Appendix G — Licences and attribution text
- "Map data © OpenStreetMap contributors (ODbL)" on OSM-based maps and in place/graph `meta.json`.
- "Bus data: PMPML GTFS via croyla/pmpml-gtfs (MIT-0), published by BLRTransit."
- "Live positions: Apli PMPML via BLRTransit, re-published by reclaim.city."
- "Traffic: PMPML bus GPS speeds and Pune City Traffic Police alerts, via reclaim.city."
- Google: the Google logo and the viewport copyright line whenever Google tiles are shown.
