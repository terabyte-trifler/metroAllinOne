# LastMile.Pune

LastMile.Pune pools auto-rickshaws and unlocks peer-to-peer parking within 500 m of Pune Metro stations — built on Next.js, Gemini (`@google/genai`), Firebase, and Google Cloud Run (`asia-south1`).

## Local Setup

1. Copy `.env.example` to `.env.local` and fill in your `GEMINI_API_KEY`, `OPS_PASSCODE`, and Firebase web config (`NEXT_PUBLIC_FIREBASE_*`).
2. Authenticate locally for Firebase Admin SDK (or run Firebase Emulators):
   ```bash
   gcloud auth application-default login
   ```
   Or with Firebase Emulators (`firebase.json`):
   ```bash
   firebase emulators:start
   ```
3. Run tests, typecheck, and dev server:
   ```bash
   npm test
   npm run typecheck
   npm run dev
   ```

## Journey planner (home page)

Door-to-door trips across PMPML buses, Pune Metro, walking and LastMile pooled autos to/from metro stations. Start from your device location (sent by POST, never in a URL), a search, or a tap on the map; deep link with `/?to=Vanaz` (old `/map` links redirect).

- `src/lib/planner.ts`: time-dependent Dijkstra over every bus stop and open metro station. The first bus you can catch uses the live feed (that bus's predicted times at your stop and the stop you get off at); later legs use timetable departures before 13:00 and route frequency after (the published GTFS lists almost nothing after mid-afternoon). Metro headways are estimated (7 min peak / 10 min off-peak, 6 am–11 pm) because there is no public metro timetable. Each leg reports `live`, `timetable` or `estimate`.
- `POST /api/plan` `{from:{lat,lng,name}, to:{…}, at?}` returns up to four itineraries with legs, map geometry and a plain-language summary. `GET /api/places?q=` searches locally (no third-party geocoder): metro stations (incl. former names), presets, all PMPML stops and ~18k OpenStreetMap places in Pune and PCMC — localities, named roads (with nicknames like JM Road and Kelkar Road), landmarks, colleges, hospitals, malls and housing. Rebuild the place list with `npm run data:places` (Overpass API; retries while it's busy). Place data © OpenStreetMap contributors, ODbL.
- Walking (`src/lib/walk.ts`) follows real streets, lanes, footpaths and steps from OpenStreetMap (`public/data/osm/walk.bin`, built by `npm run data:walk`), so a river, railway or wall between you and a stop is walked around, and walk legs are drawn along the streets. Access and egress walks go up to 1.6 km, transfers up to 520 m. Points more than 350 m from a mapped street fall back to straight line × 1.3. Data © OpenStreetMap contributors, ODbL.
- Auto routes (`src/lib/road-route.ts`) follow the OpenStreetMap road network (`public/data/osm/drive.bin`, built alongside `walk.bin` by `npm run data:walk`): planner auto legs, pool routes on the maps, and the distances the pool matcher uses. One-way streets aren't modelled yet. `POST /api/route {points:[…]}` returns the road route through 2–6 points.
- Auto-pool legs link to `/pool?station=…&dest=…`; fares use LastMile's tariff, with the pooled share assuming one co-rider.
- Traffic (`src/lib/traffic.ts`): bus ride times use the measured PMPML bus speed on each stop-to-stop segment (`live/speeds.json`, 7.6k segments): live when the trip starts within 45 min and at least 2 buses were seen, otherwise the usual speed for that hour. Auto legs scale the 22 km/h average by the median bus speed within 500 m of the auto's path against the city's daily average (clamped 10–32 km/h). Traffic-police diversions and closures (`live/incidents.json`) within 200 m of a bus leg or 400 m of an auto leg are attached to that leg and drawn on the map. `GET /api/traffic` returns the city speed and active incidents. Set `LIVE_TRAFFIC_BASE_URL=off` to plan with flat speeds.

## Base map: Google Maps

Every map (home planner and live buses, ops pooling map, rider pool page) draws its base map from Google Maps when `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is set. It uses the Map Tiles API (2D roadmap tiles, business POIs hidden), shows the Google logo and the current copyright line, and draws our buses, metro, routes and pools on top (`src/lib/base-map.ts`). The key is visible in the browser, so restrict it to your domains and to the Map Tiles API. Without a key, or if Google refuses, maps fall back to OpenFreeMap (OpenStreetMap). Routing, walking distances and place search stay on our own OpenStreetMap data.

## Auto pooling and the pooling map

Riders leaving (or heading to) the same station within 10 minutes and in the same direction (every pair within 30°) are grouped into one auto of up to 3. The matcher tries every drop order and keeps a pool only if each rider saves ≥15%, nobody's ride grows by more than 30%, and the driver earns at least the solo meter rate per km; Gemini then reviews luggage and preferences. Full pools book on the next matching tick; pools of 2 book after 3 minutes or when a rider's wait window is closing.

- **Ops screen (`/control`)** has a pooling map: each pool's road route with numbered stops and fares, riders still waiting, each pool's same-direction zone, and a panel with the pool's numbers, the checks it passed and recent rejections. In demo mode, pick Shivaji Chowk Hinjawadi and press "Spawn 4 riders": three riders heading east pool into one auto and the fourth (heading south) is rejected. "Match tick" books it.
- **Sample data:** on the ops screen (demo mode), "Load sample data" fills every open station (46) with 10–13 riders heading to real Pune places, about 465 in all. Each station gets three same-direction groups and a couple of riders going elsewhere, so it ends up with autos in different states: one open (books on the next tick), one booked and waiting for a driver to accept in `/driver`, and one with a driver on the way or completed. Shivaji Chowk Hinjawadi keeps the scripted 4-rider demo, and Vanaz has riders heading to Deccan. It also adds a crowd surge alert and two parking bookings. Groups are checked against the real matcher before they're written; bulk stations skip Gemini's AI review to stay fast (about 20 s). Each load writes about 3,000 Firestore rows, so mind the free tier's 20k writes a day. "Reset" removes everything.
- **Demo co-riders (on by default):** if the matcher finds nobody heading the same way, every new pool request gets 2 simulated co-riders placed around the rider's own destination. If the matcher still rejects the group, the co-riders are deleted and placed closer (4 levels, loosest first), so 2,204/2,208 tested routes (46 stations × 8 headings × 2 directions × 3 lengths) form a pool. Co-riders show a "Simulated" badge. Set `DEMO_CO_RIDERS=false` to turn it off.
- **Expiry:** a waiting request whose wait window closed more than 5 minutes ago is cancelled (`expired: true`) on the next matching pass, and the rider page offers to request again.
- **Rider page (`/pool/:id`)** shows the rider's own pool route, with their stop marked.
- Destinations Gemini names are pinned to our own place list for accurate coordinates.

## Listing a parking space

On `/park/list` the owner marks the exact spot on a map: tap or drag the pin, use their current location, or paste a Google Maps link. Short `maps.app.goo.gl` links are resolved by `GET /api/maps/resolve`, which follows Google redirects only. The page shows the distance to the station and blocks saving outside the 500 m circle (`CONFIG.PARK_RADIUS_M`). The server enforces the same rule on create and edit (`checkSpaceLocation`) and stores a `mapsUrl` for the spot. "Find parking" results and bookings link to Google Maps walking directions.

## Finding parking: availability you can trust

`/park/find` ranks spaces within 500 m by price, walk and how likely they are to have room. It never shows a guess as a guarantee:
- **Availability with confidence:** each space shows likely free slots, a confidence score (0–100, High/Medium/Low), why (e.g. "Reported by 2 people 6 min ago"), and when it was last checked.
  - **Fresh reports** count most; their weight halves every 25 minutes.
  - **Agreeing reports and owner reports** raise confidence.
  - **Free-vs-full reports within 30 minutes** are flagged as conflicting.
  - **Reports over an hour old** are marked stale.
  - **No reports:** the estimate falls back to the space's usual occupancy for the hour plus bookings made in the app (`src/lib/parking-availability.ts`).
- **Crowdsourced updates:** anyone at a space can report Free / Filling up / Full (`POST /api/parking/spaces/:id/reports`, one per person per space every 5 minutes). Each card shows the report history.
- **Gemini's pick:** Gemini reads the request (text or voice) and picks one of the ranked records with a reason and a trade-off. It only sees our records and must say when availability is uncertain.
- **Demand analytics:** a chart of usual demand by hour at the station, with the peak, the quiet hour and the next 3 hours.
- **Sample data:** "Load sample data" also adds 4 parking places at every station: a Maha-Metro pay-and-park lot, two driveways and a society basement, each with usage patterns, bookings in progress and fresh, aging, stale and conflicting reports.

## Platform safety console (`/safety`, operators)

A platform-edge safety monitor on Firebase and Gemini.

**Sources:**
- **Webcam or uploaded video:** Gemini vision reads a frame every 4 seconds. It counts people, people past the yellow line or on the track, train presence (with confidence), objects on the track, falls and crowding, and reports a non-platform image as such instead of guessing.
- **Demo platform:** a simulator produces exact observations. Staged events: someone crosses the line, a person on the track, a bag on the track, a fall, a crowd surge.

**Rules (`src/lib/safety.ts`):**
- **Risk levels:** someone on the track, or past the line while a train is present, is critical. Past the line, an object on the track, a fall or crowding is high.
- **Evidence confirmation:** a hazard must hold for 3 demo frames or 2 camera frames before it becomes an incident.
- **Duplicate suppression:** the same kind of incident within a minute updates the open one. Repeated sightings also escalate it to critical if a train arrives.
- **Train memory:** a train counts as present for 6 seconds after it was last seen. The operator can force "train approaching" for 30 seconds.
- **Numbering:** incidents are numbered `INC-YYYYMMDD-NNN`, separate from person IDs (P1, P2…).

**Storage:** incidents (with an evidence frame), automatic response tasks and an action log are kept in Firestore (`safetyIncidents`, `safetyTasks`, `safetyActions`) and shown live.

**Operator tools:**
- An alarm bar with Acknowledge.
- An incident timeline with evidence and conditions.
- Questions answered by Gemini from the records, citing incident numbers.
- A Gemini shift report you can download as Markdown.

Reset on `/control` clears all of it.

## Exit-gate counter and driver alerts (`/gate`, operators)

Counts passengers leaving a station and tells nearby auto drivers when riders are about to outnumber the autos.

**Sources:**
- **Webcam or uploaded footage of the exit gates:** Gemini vision counts people going out and in, people queuing at the auto stand, and autos waiting, every 4 seconds. A person stays in view for about 2 frames, so counts are halved; that makes these figures estimates.
- **Demo gate:** a simulator counts exact crossings, with train-loads of passengers and an auto stand.

**Estimate (`src/lib/gate-flow.ts`):** expected auto riders in the next 10 minutes = exits per minute (5-minute average) × 10 × 15% (`CONFIG.GATE_AUTO_SHARE`), plus the stand queue, plus waiting pool requests. This is compared with the autos waiting, at about 2 riders each.

**Alerts:**
- **When:** demand is high when expected riders are at least 6 and at least 1.5× the autos' capacity.
- **What:** a `driverAlerts` row in English, Hindi and Marathi, and a crowd snapshot that shows on `/control`.
- **Frequency:** at most every 5 minutes. While demand stays up, the live alert's numbers refresh every 30 seconds.
- **Who sees it:** `/driver` shows alerts for the driver's station and stations within 3 km (`GET /api/driver/alerts`), with distance and "Hear it" playback.
- **Manual send:** operators can also press "Notify drivers now".

## PMPML buses & the live map (home page → Stations & buses)

The home-page map shows every Pune Metro station, all 689 PMPML route directions, 7,011 stops and live buses, with the bus stops, routes and predicted arrivals within 500 m of each station. It needs no Firebase or Gemini setup.

- **Static data** is built from the open [croyla/pmpml-gtfs](https://github.com/croyla/pmpml-gtfs) feed (MIT-0) into `public/data/pmpml/` and committed. Refresh it when the feed updates (current feed runs to 13 May 2027):
  ```bash
  npm run data:bus            # downloads the latest feed
  npm run data:bus -- feed.zip
  ```
- **Live buses** come from PMPML's Apli PMPML app via BLRTransit's community feed, re-published by [maps.reclaim.city](https://maps.reclaim.city/pmpml/). The server fetches it at most once per 15 s (`src/lib/buses.ts`) and serves `GET /api/buses/live` and `GET /api/buses/station/:id` (both public). Override with `LIVE_BUS_FEED_URL`, or set it to `off`. Get the publisher's agreement before relying on it in production.
- **Stations** live in `src/lib/metro-stations.ts`. After changing them, bump `STATIONS_VERSION` and re-run `npm run data:bus` so `station-bus.json` matches.

## Deploy Security Rules & Indexes

```bash
firebase deploy --only firestore,storage
```

## Deploy to Cloud Run (`asia-south1`)

Commit `.env.production` containing only public `NEXT_PUBLIC_FIREBASE_*` values, then run:

```bash
gcloud run deploy lastmile-pune --source . --region asia-south1 \
  --allow-unauthenticated --min-instances 1 --max-instances 1 --memory 1Gi \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest,OPS_PASSCODE=ops-passcode:latest \
  --set-env-vars GEMINI_MODEL=gemini-flash-latest,GEMINI_TTS_MODEL=gemini-3.8-flash-tts,FIREBASE_STORAGE_BUCKET=<project-id>.firebasestorage.app
```
