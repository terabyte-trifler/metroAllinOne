# METRO ALL IN ONE APP: One AI Copilot for the Whole Pune Metro Journey

🚇 **Pune Metro Hackathon 2026: AI for Last-Mile Mobility & Station Safety**

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Gemini](https://img.shields.io/badge/Google-Gemini-4285F4?logo=googlegemini&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Firestore%20%7C%20Auth-FFCA28?logo=firebase&logoColor=black)
![Cloud Run](https://img.shields.io/badge/Cloud%20Run-asia--south1-4285F4?logo=googlecloud&logoColor=white)
![MapLibre](https://img.shields.io/badge/MapLibre-GL%205-396CB2)

> *"Metro gets you to the station. We get you everywhere else: home, to work, to a parking spot, and safely off the platform."*

---

## 🎯 Executive Summary & the Pune Metro Problem

Pune Metro has 46 open stations across the Purple, Aqua and Pink lines, but the trip doesn't end at the fare gate:

- **Last mile:** commuters step out to an auto stand where every rider takes a separate, full-fare auto to places a few hundred metres apart.
- **Parking:** the people who would drive to the metro can't find or trust parking near the station, so they drive all the way instead.
- **Platform safety:** CCTV records slips, falls and edge breaches only for review afterwards.
- **Station operations:** controllers have no live view of exit crowds, waiting riders or available autos.

**METRO ALL IN ONE APP** (codebase: `lastmile-pune`) puts the whole journey into one app, for four kinds of user: riders, auto drivers, parking owners and station operators. It addresses:

- **Door-to-door journey planning:** bus + metro + walk + pooled auto itineraries across 689 PMPML bus routes, 7,011 stops and every open metro station, using live bus positions and live road speeds.
- **AI auto pooling:** riders say where they're going in Marathi, Hindi or English. The matcher groups up to 3 same-direction riders into one auto, so each rider saves at least 15%, nobody's detour exceeds 30%, and the driver earns at least the solo per-km rate.
- **Fair fares, verified rides:** each stretch of the trip is split among the riders aboard for it. Gemini reads the auto's number plate and the meter photo, then explains each rider's share in their own language.
- **Peer-to-peer parking within 500 m:** owners list a driveway or society slot by photo. Commuters search by voice and see availability with a **confidence score**, never a guess shown as a guarantee.
- **Platform-edge safety:** Gemini vision watches the platform for people past the yellow line or on the track, objects on the track, falls and crowding. Each hazard opens an evidence-backed incident with response tasks.
- **Exit-gate demand → driver alerts:** counts passengers leaving the gates and alerts nearby auto drivers in three languages *before* riders outnumber autos.

---

## 🏗️ System Architecture: The "Engines & Brain" Paradigm

The app keeps **decisions deterministic and auditable** and uses AI where only AI helps: understanding speech, photos and video, and explaining results to people.

```
 Phone / laptop browser
 ├─ Next.js 15 pages (React 19 + Tailwind + MapLibre)
 ├─ Firebase JS SDK: anonymous sign-in, live Firestore listeners (read-only)
 └─ fetch /api/*  with a Firebase ID token
          │
          ▼
 Next.js route handlers on Cloud Run (asia-south1)
 ├─ ⚙️  Engines: matching · fare · planner · walk · road-route · parking ·
 │      parking-availability · safety · gate-flow · traffic · places
 ├─ 🧠 gemini.ts: 17 calls, JSON schemas, model fallback chain, call logging
 ├─ Firebase Admin SDK: every database write happens on the server
 └─ Static data: PMPML GTFS, OSM walking/road graphs, 18k-place gazetteer
          │                               │
          ▼                               ▼
 Firebase (Firestore, Auth, Storage)   Gemini API (multimodal + TTS)
```

### 1. ⚙️ The Engines: Deterministic, Testable Logic

- **Pool matcher (`matching.ts`):**
  - Groups riders leaving within **10 min** of each other whose headings from the station are all within **30°** of each other.
  - For each pair and triple, tries every drop order and keeps the shortest road route.
  - Rejects any pool that fails a win condition and records the numbers behind each rejection.
- **Fair fare split (`fare.ts`):**
  - The fixed part of the fare is split equally.
  - Each road stretch's kilometres are split among the riders aboard for it.
  - Shares always add up to the meter total.
- **Journey planner (`planner.ts`):**
  - A time-dependent Dijkstra over bus, metro, street walking and pooled autos.
  - Each leg is labelled *live*, *timetable* or *estimate*.
  - About 140 ms per plan.
- **Street graphs (`walk.ts`, `road-route.ts`):**
  - Built from OpenStreetMap: 388k walking nodes and 347k road nodes.
  - Walks go around rivers and railways instead of straight through them; auto distances are real road distances.
- **Parking confidence (`parking-availability.ts`):**
  - Crowd reports lose half their weight every 25 minutes. Agreeing reports and owner reports raise confidence.
  - Free and full reports within 30 minutes of each other are flagged as **conflicting**; reports over an hour old are marked **stale**.
- **Safety rules (`safety.ts`):**
  - Hazards must persist across frames before an incident opens.
  - Repeated sightings within 60 s update the open incident instead of creating a new one, and escalate it to critical if a train arrives.
  - A train stays "present" for 6 s after it was last seen.
- **Gate demand (`gate-flow.ts`):**
  - Expected auto riders in the next 10 min = exits/min × 10 × 15% + stand queue + waiting pool requests.
  - Demand counts as **high** at ≥ 6 riders and ≥ 1.5× the waiting autos' capacity.

### 2. ⚡ Win Conditions & Escalation Matrix

**A pool is formed only if:**

| Check | Rule |
|---|---|
| Detour | No rider's ride is more than **1.30×** their direct route |
| Saving | Every rider saves **≥ 15%** vs a solo auto |
| Driver fairness | Driver ₹/km ≥ the longest rider's solo ₹/km |
| To-station trips | Pickup leg ≤ 5 min and nobody misses their train |
| Booking | 3 riders, *or* 2 riders after 3 min, *or* a rider's window is closing. It must also pass two consecutive matching ticks. |

**Platform safety severity:**

| Tier | Trigger | Automatic response tasks |
|---|---|---|
| **High** | Person past the yellow line (no train), object on track, fall, overcrowding | PA announcement, staff to the edge zone, first-aid kit, open extra gates |
| **Critical** | Person **on the track**, or past the line **while a train is present** | Ask the controller to stop or hold trains, send staff with the emergency kit, immediate PA |

A hazard must hold for **3 simulator frames** or **2 camera frames** before an incident opens. Incidents are numbered `INC-YYYYMMDD-NNN`.

### 3. 🧠 The Brain: Gemini Multimodal Copilot

**17 Gemini calls, all on the server.** Each call returns JSON validated against a schema, has a 15 s timeout, and tries a chain of models in order. If every model fails, the app falls back to a manual path, so a failed AI call never blocks the user.

| Model | Used for |
|---|---|
| `gemini-flash-lite-latest` (fallbacks: `gemini-3.5-flash-lite`, `gemini-flash-latest`) | Understanding voice and text, vision, pool review, explanations, Q&A, reports |
| `gemini-3.8-flash-tts` (fallback: `gemini-2.5-flash-preview-tts`) | Spoken confirmations, driver briefings, alerts read aloud |

- **Voice in, voice out:** riders speak a destination in Marathi, Hindi or English and hear the confirmation back in the same language.
- **Vision:**
  - Number-plate check and meter reading.
  - Parking-space assessment from a photo, and vehicle check-in proof.
  - Auto-stand crowd count.
  - Platform frames: people, line breaches, track, train, falls, crowding.
  - Exit-gate counts.
- **Grounded reasoning:**
  - Reviews pools for luggage and rider preferences.
  - Picks a parking space only from our own ranked records.
  - Answers operator questions citing pool and incident IDs.
- **Reports:** writes an end-of-day station report and a platform-safety shift report (Markdown download).
- **Honest by design:** prompts forbid certainty about availability. Every simulated rider, pool, alert, payment and incident carries a **"Simulated"** badge.

---

## 💻 Screens: One App, Four Roles

| Screen | Route | User | Live capabilities |
|---|---|---|---|
| **Journey Planner & Live Map** | `/` | Everyone | From/To search, my location or map pick, up to 4 itineraries, live PMPML buses, station catchments, traffic diversions |
| **Auto Pool** | `/pool`, `/pool/:id` | Rider | Voice/text request, "still on the train", women-only pool, live match status, co-riders' first names, route map, plate check, meter photo, per-rider fare split |
| **Driver Console** | `/driver` | Auto driver | Pools to accept, drops and fare, spoken briefing, "Riders waiting near you" alerts in 3 languages |
| **List My Space** | `/park/list` | Parking owner | Map pin with 500 m circle, paste a Google Maps link, photo → Gemini-drafted listing |
| **Find Parking** | `/park/find`, `/park/booking/:id` | Commuter | Voice search, Gemini's pick, availability with confidence, Free/Filling/Full reports, booking, check-in photo, mock UPI pay |
| **Station Control** | `/control` | Operator | Status lamps, counters, pooling map with "How this pool was made", decision log, Ask the station, crowd photo, end-of-day report, demo controls |
| **Platform Safety** | `/safety` | Operator | Demo / webcam / uploaded video, alarm bar, incident timeline with evidence, tasks, action log, force-train, Q&A, shift report |
| **Exit-Gate Counter** | `/gate` | Operator | Exits per minute chart, auto demand estimate, "What nearby drivers see", Notify drivers now |

The whole UI is available in **English, हिंदी and मराठी**, with ≥ 48 px tap targets, and is built for phones first.

---

## 📁 Standardized Incident Record Format

Every confirmed platform hazard is stored in Firestore (`safetyIncidents`), with its response tasks in `safetyTasks` and an audit trail in `safetyActions`:

```
safetyIncidents/<auto-id>     # incident: type, severity, conditions, evidence frame
safetyTasks/<auto-id>         # one per response task, ticked off by staff
safetyActions/<auto-id>       # opened / escalated / acknowledged / resolved / task_done / question / report
safetyCounters/<station>-<day> # daily INC numbering
```

**Sample incident:**

```json
{
  "number": "INC-20261205-003",
  "stationId": "pcmc",
  "type": "edge_breach_train",
  "severity": "critical",
  "status": "open",
  "title": "Edge breach with a train present",
  "conditions": [
    "6 people on the platform",
    "1 past the yellow line (P4)",
    "Train present (92% sure)",
    "Held for 3 frames"
  ],
  "evidence": "data:image/jpeg;base64,…",
  "description": "One person is standing beyond the yellow line as a train enters the platform.",
  "frames": 3,
  "source": "camera",
  "firstSeenAt": "2026-12-05T09:50:42.124Z",
  "lastSeenAt": "2026-12-05T09:50:46.310Z",
  "isSimulated": false
}
```

Tasks opened automatically for this incident:

- "PA announcement now: step back behind the yellow line"
- "Ask the station controller to hold the approaching train"
- "Send the nearest staff to the platform edge"

Every pool decision (formed, rejected, booked, alert) is logged the same way in `decisions`, with the numbers behind it, so operators can ask *"why wasn't Deepa pooled?"* and get a cited answer.

---

## 🚀 Quickstart & Demonstration Guide

### Prerequisites

- Node.js 22+
- A Firebase project (Firestore in `asia-south1`, Anonymous Auth enabled)
- A Gemini API key from Google AI Studio
- Optional: a Google Maps Map Tiles API key (otherwise maps use OpenStreetMap tiles)

### 1. Installation

```bash
# Clone the repository
git clone https://github.com/terabyte-trifler/twest.git
cd twest

# Install dependencies
npm install

# Configure environment
cp .env.example .env.local
# fill in GEMINI_API_KEY, OPS_PASSCODE and the NEXT_PUBLIC_FIREBASE_* values
# (plus FIREBASE_SERVICE_ACCOUNT_JSON locally, or run: gcloud auth application-default login)

# Deploy Firestore security rules and indexes
firebase deploy --only firestore
```

### 2. Launch the App

```bash
npm run dev
```

Open 👉 **https://lastmile-pune-899797858207.asia-south1.run.app/**. The operator screens (`/control`, `/safety`, `/gate`) ask for `OPS_PASSCODE`.

### 3. Tests & Type Check

```bash
npm test          # unit tests: matching, fare split, planner, walking, parking, safety rules, gate demand
npm run typecheck
```

### 4. Rebuild Open Data (optional)

```bash
npm run data:bus      # PMPML GTFS → public/data/pmpml/
npm run data:places   # OpenStreetMap places → public/data/osm/places.json
npm run data:walk     # OpenStreetMap walking + road graphs (slow: Overpass retries)
```

---

## 🏆 Hackathon Demonstration Flow (Judging Walkthrough)

### Step 1: Plan a Trip (Rider)

1. Open `/`, then search **From** a locality and **To** an office or college.
2. Show itineraries that mix bus, metro, a street-following walk and a **pooled auto** leg, each labelled live, timetable or estimate.
3. Open **Stations & buses** to show live PMPML buses moving and arrivals at a station.

### Step 2: AI Auto Pooling (Rider + Operator + Driver)

1. On `/control`, unlock, pick **Shivaji Chowk Hinjawadi**, and press **Load sample data**, then **Spawn 4 riders**.
2. Three riders heading east are pooled into one auto. The fourth, Deepa, is **rejected** for heading the other way, and the pooling map shows why.
3. Press **Match tick** to book the pool.
4. On `/driver`, **Accept** the pool to hear the spoken briefing in Marathi.
5. On the rider page, check the plate photo, read the meter, and see each rider's fair share and saving.

### Step 3: Parking You Can Trust (Owner + Commuter)

1. On `/park/list`, drop a pin. Show that a spot outside 500 m is blocked, then let Gemini draft the listing from a photo.
2. On `/park/find`, say *"bike parking from 9 to 6, covered"*.
3. Show Gemini's pick, the confidence scores, and the conflicting and stale flags. Book a space and check in with a photo.

### Step 4: Platform Emergency (Operator)

1. On `/safety`, use the **Demo platform** and stage **"Cross the line"**, then **force the train**.
2. The incident escalates to **CRITICAL: Edge breach with a train present**. The alarm bar fires and response tasks appear.
3. Switch to **Webcam / Upload video** to show Gemini reading real frames every 4 s.
4. Ask *"How many critical incidents this shift and how fast were they acknowledged?"*, then download the **shift report**.

### Step 5: Exit-Gate Surge → Drivers Notified

1. On `/gate`, press **Train arrives now**. Exits per minute spike and expected auto riders exceed the waiting autos.
2. A trilingual alert goes out. On `/driver`, show **"Riders waiting near you"** with **Hear it**.

---

## 🛠️ Technology Stack

| Layer | Component | Specification |
|---|---|---|
| Framework | Next.js 15 (App Router) | Pages + API route handlers, `output: "standalone"` |
| UI | React 19, TypeScript 5.8, Tailwind CSS 3.4, lucide-react | Mobile-first, trilingual UI |
| Maps | MapLibre GL 5 | OpenFreeMap tiles, or Google Map Tiles API when a key is set |
| AI Reasoning & Vision | Gemini API via `@google/genai` | 17 structured-output calls, model fallback chain, 15 s timeouts |
| Voice | Gemini TTS | Spoken output in Marathi, Hindi and English (16 kHz WAV voice input) |
| Database & Live Updates | Cloud Firestore (`asia-south1`) | `onSnapshot` listeners; all writes via Firebase Admin SDK |
| Identity | Firebase Auth | Anonymous sign-in, `operator` custom claim via passcode |
| Routing | Own TypeScript Dijkstra | OpenStreetMap walking and road graphs (binary, typed arrays) |
| Transit Data | PMPML GTFS + live feed | 689 route directions, 7,011 stops, live buses (15 s cache), road speeds and diversions |
| Simulators | HTML Canvas 2D | Platform and exit-gate simulators for demos without cameras |
| Tests | Node test runner via `tsx --test` | Unit tests over the deterministic engines |
| Hosting | Docker on Google Cloud Run | `asia-south1`, port 8080, secrets in Secret Manager |

---

## ☁️ Deploy to Google Cloud Run

```bash
gcloud run deploy lastmile-pune --source . --region asia-south1 \
  --allow-unauthenticated --min-instances 1 --max-instances 1 --memory 1Gi \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest,OPS_PASSCODE=ops-passcode:latest \
  --set-env-vars GEMINI_MODEL=gemini-flash-lite-latest,GEMINI_TTS_MODEL=gemini-3.8-flash-tts
```

Keep `--max-instances 1`: the safety and gate engines keep live per-station state in server memory. Add the Cloud Run URL to Firebase Auth's authorized domains.

---

## 🔒 Security, Safety & Privacy Disclaimer

- **No client writes:**
  - Firestore rules deny every write from the browser; all writes go through server routes that verify the Firebase ID token.
  - Operator screens require the `operator` claim.
- **Zero API key leakage:**
  - The Gemini key and admin credentials live only on the server (Secret Manager on Cloud Run) and never appear in client bundles.
  - The browser-visible Maps key should be restricted to your domains.
- **Location privacy:**
  - Your location is sent by POST, never in a URL. Place search runs on our own gazetteer and never leaves the server.
  - Co-riders see first names only.
- **Camera frames:** platform and gate frames are sent to the Gemini API for analysis, and only a small evidence still is kept with each incident. No facial recognition is performed, and people are tracked only as anonymous IDs (P1, P2…).
- **Operational prototype:**
  - Train holds, PA announcements, UPI payment and driver dispatch are simulated decision-support hooks for operators.
  - The app does **not** replace certified railway signalling (SIL-4) or official CCTV systems.
- **Open-data attribution:**
  - Map data © OpenStreetMap contributors (ODbL).
  - PMPML GTFS via croyla/pmpml-gtfs (MIT-0).
  - Live buses via BLRTransit / maps.reclaim.city (production use needs the publisher's agreement).

---

## 📚 Further Documentation

- [`docs/SRS.md`](docs/SRS.md): full Software Requirements Specification (algorithms, prompts, schemas, collections, rules, all API routes).
- [`docs/TECHNICAL.md`](docs/TECHNICAL.md): detailed feature notes (planner, buses, pooling, parking, safety, gate).

---

## 👥 Authors & Acknowledgments

Developed by **Gurnoor Singh** for the **Pune Metro Hackathon 2026**.

Built with Google Gemini, Firebase and Cloud Run. Thanks to the OpenStreetMap community, the PMPML GTFS maintainers and BLRTransit for open transit data.
