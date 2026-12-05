"use client";

import { useCallback, useEffect, useState } from "react";
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Database,
  FileText,
  HelpCircle,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PoolExplainer } from "@/components/PoolExplainer";
import { PoolMap } from "@/components/LazyMaps";
import { SignedPhoto } from "@/components/SignedPhoto";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { useStationId } from "@/lib/client-session";
import {
  authedFetch,
  ensureSignedIn,
  ensureOperator,
  hasOperatorClaim,
  isFirebaseClientConfigured,
} from "@/lib/firebase-client";
import { getClientDb } from "@/lib/firebase-db";
import { istHms } from "@/lib/geo";
import { setVisibleInterval } from "@/lib/visible-interval";
import { uploadPhoto } from "@/lib/media";
import { getStationById } from "@/lib/metro-stations";
import type {
  CrowdSnapshot,
  DecisionLog,
  DemandLevel,
  Pool,
  TripRequest,
} from "@/lib/types";

interface SummaryData {
  lamps: {
    demandLevel: DemandLevel;
    autosAvailable: number;
    openPools: number;
    parkingOccupancyPct: number;
  };
  counters: {
    poolsToday: number;
    rupeesSaved: number;
    soloAutosAvoided: number;
    waitingCount: number;
  };
}

const QUICK_QUESTIONS = [
  "Why was the last rider rejected?",
  "Which pools saved riders the most rupees?",
  "How much did drivers earn per km on booked pools?",
];

export default function StationControlPage() {
  const [stationId] = useStationId();
  const station = getStationById(stationId);

  const [isOp, setIsOp] = useState<boolean | null>(null);
  const [passcode, setPasscode] = useState("");
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [pools, setPools] = useState<Pool[]>([]);
  const [waitingRiders, setWaitingRiders] = useState<TripRequest[]>([]);
  const [decisions, setDecisions] = useState<DecisionLog[]>([]);
  const [crowds, setCrowds] = useState<CrowdSnapshot[]>([]);
  const [selectedPoolId, setSelectedPoolId] = useState<string | null>(null);
  const [expandedDecisionId, setExpandedDecisionId] = useState<string | null>(
    null
  );

  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [demoMsg, setDemoMsg] = useState<string | null>(null);

  const [question, setQuestion] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askResult, setAskResult] = useState<{
    answer: string;
    cited_pool_ids: string[];
  } | null>(null);

  const [crowdBusy, setCrowdBusy] = useState(false);
  const [manualDemand, setManualDemand] = useState<DemandLevel>("high");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportText, setReportText] = useState<string | null>(null);

  useEffect(() => {
    ensureOperator()
      .then((ok) => setIsOp(ok))
      .catch(() => setIsOp(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginErr(null);
    try {
      const res = await authedFetch("/api/ops/login", {
        method: "POST",
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginErr(data.error || "Invalid passcode");
        return;
      }
      const ok = await hasOperatorClaim(true);
      setIsOp(ok || true);
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoginBusy(false);
    }
  };

  const fetchSummary = useCallback(async () => {
    if (!isOp) return;
    try {
      const res = await authedFetch(
        `/api/ops/summary?station_id=${encodeURIComponent(stationId)}`
      );
      if (res.ok) {
        setSummary((await res.json()) as SummaryData);
      }
    } catch {
      // ignore
    }
  }, [isOp, stationId]);

  useEffect(() => {
    if (!isOp) return;
    void fetchSummary();
    const stop = setVisibleInterval(() => void fetchSummary(), 10_000); // Every 10 s per FR-S2
    return stop;
  }, [isOp, fetchSummary]);

  // Firestore live listeners with retry back-off (§8.7 & FR-S3)
  useEffect(() => {
    if (!isOp || !isFirebaseClientConfigured()) return;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubs: Array<() => void> = [];

    const startListeners = async (attempt = 0) => {
      try {
        await ensureSignedIn();
        if (cancelled) return;
        const db = getClientDb();

        const scheduleRetry = () => {
          if (cancelled) return;
          for (const u of unsubs) u();
          unsubs.length = 0;
          const delay = Math.min(15_000, 1500 * Math.pow(2, attempt));
          retryTimer = setTimeout(() => void startListeners(attempt + 1), delay);
        };

        unsubs.push(
          onSnapshot(
            query(
              collection(db, "pools"),
              where("stationId", "==", stationId),
              orderBy("createdAt", "desc"),
              limit(50)
            ),
            (snap) => {
              setPools(
                snap.docs.map((d) => ({ ...(d.data() as Pool), id: d.id }))
              );
            },
            scheduleRetry
          )
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, "tripRequests"),
              where("stationId", "==", stationId),
              where("status", "==", "waiting"),
              orderBy("readyAt", "asc"),
              limit(50)
            ),
            (snap) => {
              setWaitingRiders(
                snap.docs.map((d) => ({ ...(d.data() as TripRequest), id: d.id }))
              );
            },
            scheduleRetry
          )
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, "decisions"),
              where("stationId", "==", stationId),
              orderBy("createdAt", "desc"),
              limit(50)
            ),
            (snap) => {
              setDecisions(
                snap.docs.map((d) => ({ ...(d.data() as DecisionLog), id: d.id }))
              );
            },
            scheduleRetry
          )
        );

        unsubs.push(
          onSnapshot(
            query(
              collection(db, "crowdSnapshots"),
              where("stationId", "==", stationId),
              orderBy("createdAt", "desc"),
              limit(50)
            ),
            (snap) => {
              setCrowds(
                snap.docs.map((d) => ({
                  ...(d.data() as CrowdSnapshot),
                  id: d.id,
                }))
              );
            },
            scheduleRetry
          )
        );
      } catch {
        if (!cancelled) {
          retryTimer = setTimeout(() => void startListeners(attempt + 1), 3000);
        }
      }
    };

    void startListeners();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      for (const u of unsubs) u();
    };
  }, [isOp, stationId]);

  const runDemoAction = async (
    label: string,
    url: string,
    body?: Record<string, unknown>
  ) => {
    setDemoBusy(label);
    setDemoMsg(null);
    try {
      const res = await authedFetch(url, {
        method: "POST",
        body: body ? JSON.stringify(body) : "{}",
      });
      const data = await res.json();
      if (!res.ok) {
        setDemoMsg(data.error || `${label} failed`);
      } else {
        setDemoMsg(
          label === "spawn"
            ? `Spawned 4 demo riders (${data.match?.poolsFormed || 0} pool formed, ${data.match?.rejectedCount || 0} rejected).`
            : label === "tick"
              ? `Tick complete: ${data.poolsFormed} formed, ${data.poolsBooked} booked.`
              : label === "sample"
                ? `Loaded sample data across ${data.stationsSeeded} stations (${data.ridersCreated} riders, ${data.parkingSpacesCreated} spaces).`
                : label === "routes"
                  ? `Formed ${data.poolsFormed} of ${data.routes} route pools across ${data.stations} stations${data.missing?.length ? ` (${data.missing.length} routes failed the matcher's rules)` : ""}.`
                  : `Reset complete (${data.deleted} rows cleared).`
        );
        void fetchSummary();
      }
    } finally {
      setDemoBusy(null);
    }
  };

  const handleAsk = async (q: string) => {
    if (!q.trim()) return;
    setQuestion(q);
    setAskBusy(true);
    try {
      const res = await authedFetch("/api/ops/ask", {
        method: "POST",
        body: JSON.stringify({ station_id: stationId, question: q }),
      });
      const data = await res.json();
      if (res.ok) {
        setAskResult({
          answer: data.answer,
          cited_pool_ids: data.cited_pool_ids || [],
        });
      }
    } finally {
      setAskBusy(false);
    }
  };

  const handleAckCrowd = async (crowdId: string, notifyDrivers: boolean) => {
    const res = await authedFetch(`/api/ops/alerts/${crowdId}/ack`, {
      method: "POST",
      body: JSON.stringify({ notify_drivers: notifyDrivers }),
    });
    const data = await res.json();
    if (!res.ok) {
      setDemoMsg(data.error || "Could not acknowledge crowd alert");
    } else {
      setDemoMsg(
        notifyDrivers
          ? "Crowd alert acknowledged & nearby drivers notified!"
          : "Crowd alert acknowledged."
      );
    }
  };

  const handleCrowdPhoto = async (file: File) => {
    setCrowdBusy(true);
    try {
      const up = await uploadPhoto("crowd", file);
      await authedFetch("/api/ops/crowd", {
        method: "POST",
        body: JSON.stringify({
          station_id: stationId,
          photo_path: up.path,
        }),
      });
      void fetchSummary();
    } catch {
      setDemoMsg("Photo upload unavailable — use manual crowd demand control.");
    } finally {
      setCrowdBusy(false);
    }
  };

  const handleManualCrowd = async () => {
    setCrowdBusy(true);
    try {
      await authedFetch("/api/ops/crowd", {
        method: "POST",
        body: JSON.stringify({
          station_id: stationId,
          manual_demand: manualDemand,
          people_min: manualDemand === "high" ? 12 : manualDemand === "medium" ? 5 : 1,
          people_max: manualDemand === "high" ? 18 : manualDemand === "medium" ? 8 : 3,
          autos_present: 2,
          is_simulated: true,
        }),
      });
      void fetchSummary();
    } finally {
      setCrowdBusy(false);
    }
  };

  const handleReport = async () => {
    setReportBusy(true);
    try {
      const res = await authedFetch("/api/ops/report", {
        method: "POST",
        body: JSON.stringify({ station_id: stationId }),
      });
      const data = await res.json();
      if (res.ok) setReportText(data.report);
    } finally {
      setReportBusy(false);
    }
  };

  if (isOp === null) {
    return (
      <AppShell wide>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
        </div>
      </AppShell>
    );
  }

  if (!isOp) {
    return (
      <AppShell>
        <form
          onSubmit={handleLogin}
          className="mx-auto max-w-md space-y-4 rounded-squircle border-2 border-neutral-950 bg-white p-6 shadow-sm"
        >
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-acid">
            <Lock className="h-5 w-5 text-neutral-950" />
          </div>
          <h1 className="text-2xl font-medium tracking-brand">
            Station Control Login
          </h1>
          <p className="text-sm text-neutral-600">
            Enter the Maha-Metro operator passcode to unlock Station Control, Platform Safety, and Exit-Gate consoles.
          </p>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Operator passcode"
            className="min-h-[48px] w-full rounded-xl border border-neutral-300 px-3.5 text-base"
          />
          {loginErr && <p className="text-xs font-medium text-rose-600">{loginErr}</p>}
          <button
            type="submit"
            disabled={loginBusy || !passcode.trim()}
            className="min-h-[48px] w-full rounded-xl border-2 border-neutral-950 bg-acid text-sm font-semibold text-neutral-950 disabled:opacity-50"
          >
            {loginBusy ? "Verifying…" : "Unlock Operator Console"}
          </button>
        </form>
      </AppShell>
    );
  }

  const activeAlarm = crowds.find(
    (c) =>
      c.demandLevel === "high" &&
      !c.acknowledgedAt &&
      Date.now() - c.createdAt < 15 * 60_000
  );
  const selectedPool =
    pools.find((p) => p.id === selectedPoolId) || pools[0] || null;
  const poolById = new Map(pools.map((p) => [p.id, p]));

  return (
    <AppShell wide>
      <div className="space-y-6">
        {/* Header + Demo Tools */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-medium tracking-brand">
              Maha-Metro Station Control · {station?.name || stationId}
            </h1>
            <p className="text-sm text-neutral-600">
              Live pooling telemetry, deterministic decision audit log, crowd alarms & AI station assistant.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-neutral-200 bg-neutral-50 p-2">
            <span className="px-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Demo Tools:
            </span>
            <button
              type="button"
              disabled={Boolean(demoBusy)}
              onClick={() =>
                void runDemoAction("spawn", "/api/demo/spawn", {
                  station_id: stationId,
                })
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-950 bg-acid px-3 text-xs font-semibold text-neutral-950"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{demoBusy === "spawn" ? "Spawning…" : "Spawn 4 riders"}</span>
            </button>
            <button
              type="button"
              disabled={Boolean(demoBusy)}
              onClick={() =>
                void runDemoAction("tick", "/api/match/tick", {
                  station_id: stationId,
                })
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium hover:border-neutral-950"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Match tick</span>
            </button>
            <button
              type="button"
              disabled={Boolean(demoBusy)}
              onClick={() => void runDemoAction("sample", "/api/demo/sample")}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium hover:border-neutral-950"
            >
              <Database className="h-3.5 w-3.5" />
              <span>
                {demoBusy === "sample" ? "Loading 46 stations…" : "Load sample data"}
              </span>
            </button>
            <button
              type="button"
              disabled={Boolean(demoBusy)}
              onClick={() => void runDemoAction("routes", "/api/demo/routes")}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium hover:border-neutral-950"
            >
              <Database className="h-3.5 w-3.5" />
              <span>
                {demoBusy === "routes" ? "Pooling every route…" : "Pools on every route"}
              </span>
            </button>
            <button
              type="button"
              disabled={Boolean(demoBusy)}
              onClick={() => void runDemoAction("reset", "/api/demo/reset")}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-medium text-rose-900 hover:border-rose-600"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {demoMsg && (
          <div className="rounded-xl border border-neutral-300 bg-neutral-50 px-4 py-2.5 text-sm font-medium text-neutral-900">
            {demoMsg}
          </div>
        )}

        {/* Crowd Surge Alarm Bar (FR-S7) */}
        {activeAlarm && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-squircle border-2 border-rose-600 bg-rose-50 p-4 text-rose-950">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-6 w-6 shrink-0 text-rose-600" />
              <div>
                <div className="flex items-center gap-2 font-semibold">
                  <span>High Auto-Stand Crowd Surge</span>
                  {activeAlarm.isSimulated && <SimulatedBadge />}
                </div>
                <p className="text-xs text-rose-800">
                  {activeAlarm.peopleMin}–{activeAlarm.peopleMax} passengers waiting ·{" "}
                  {activeAlarm.autosPresent} autos visible · {activeAlarm.notes}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleAckCrowd(activeAlarm.id, false)}
                className="min-h-[42px] rounded-xl border border-rose-400 bg-white px-3.5 text-xs font-medium"
              >
                Acknowledge
              </button>
              <button
                type="button"
                onClick={() => void handleAckCrowd(activeAlarm.id, true)}
                className="min-h-[42px] rounded-xl bg-neutral-950 px-4 text-xs font-semibold text-acid"
              >
                Acknowledge & Notify Drivers
              </button>
            </div>
          </div>
        )}

        {/* Status Lamps + Counters (FR-S2) */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8">
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">Demand</div>
            <div className="mt-1 flex items-center gap-1.5 text-lg font-semibold capitalize">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  summary?.lamps.demandLevel === "high"
                    ? "bg-rose-500"
                    : summary?.lamps.demandLevel === "medium"
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                }`}
              />
              {summary?.lamps.demandLevel || "low"}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">Autos ready</div>
            <div className="mt-1 text-lg font-semibold">
              {summary?.lamps.autosAvailable ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">Open pools</div>
            <div className="mt-1 text-lg font-semibold">
              {summary?.lamps.openPools ?? pools.filter((p) => p.status === "open").length}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">
              Parking occ.
            </div>
            <div className="mt-1 text-lg font-semibold">
              {summary?.lamps.parkingOccupancyPct ?? 0}%
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-950 bg-acid/40 p-3.5">
            <div className="text-[11px] uppercase text-neutral-700">Pools today</div>
            <div className="mt-1 text-lg font-bold">
              {summary?.counters.poolsToday ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-950 bg-acid/40 p-3.5">
            <div className="text-[11px] uppercase text-neutral-700">₹ saved</div>
            <div className="mt-1 text-lg font-bold">
              ₹{summary?.counters.rupeesSaved ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-950 bg-acid/40 p-3.5">
            <div className="text-[11px] uppercase text-neutral-700">
              Autos avoided
            </div>
            <div className="mt-1 text-lg font-bold">
              {summary?.counters.soloAutosAvoided ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">Waiting now</div>
            <div className="mt-1 text-lg font-semibold">
              {summary?.counters.waitingCount ?? waitingRiders.length}
            </div>
          </div>
        </div>

        {/* Main 2-column Control Grid */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 7 cols: Pooling Map + Explainer + Live Board */}
          <div className="space-y-5 lg:col-span-7">
            {station && (
              <PoolMap
                station={station}
                pools={pools.filter((p) => p.status !== "cancelled")}
                waitingRequests={waitingRiders}
                selectedPoolId={selectedPool?.id || null}
                onSelectPool={(id) => setSelectedPoolId(id)}
                className="h-[380px]"
              />
            )}

            <PoolExplainer pool={selectedPool} decisions={decisions} />

            {/* Live Pools & Waiting Riders Board */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-neutral-600">
                Live Pools ({pools.length}) & Waiting Riders ({waitingRiders.length})
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {pools.slice(0, 8).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPoolId(p.id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      selectedPool?.id === p.id
                        ? "border-neutral-950 bg-yellow-50/60"
                        : "border-neutral-200 hover:border-neutral-400"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="uppercase">{p.status}</span>
                      <span>
                        {p.routeKm} km · ₹{p.meterFare ?? p.estFare}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-neutral-700">
                      {p.members.map((m) => `${m.firstName} (₹${m.share})`).join(", ")}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right 5 cols: Ask the Station, Decision Log, Crowd Photo, Report */}
          <div className="space-y-5 lg:col-span-5">
            {/* Ask the Station (FR-S6) */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <HelpCircle className="h-4 w-4" />
                <span>Ask the Station (last 50 decisions)</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {QUICK_QUESTIONS.map((qq) => (
                  <button
                    key={qq}
                    type="button"
                    onClick={() => void handleAsk(qq)}
                    className="rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs hover:border-neutral-950"
                  >
                    {qq}
                  </button>
                ))}
              </div>
              <div className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask about pools, rejections, savings…"
                  className="min-h-[42px] flex-1 rounded-xl border border-neutral-300 px-3 text-sm"
                />
                <button
                  type="button"
                  disabled={askBusy || !question.trim()}
                  onClick={() => void handleAsk(question)}
                  className="min-h-[42px] rounded-xl bg-neutral-950 px-4 text-xs font-semibold text-acid disabled:opacity-50"
                >
                  {askBusy ? "…" : "Ask"}
                </button>
              </div>
              {askResult && (
                <div className="mt-3 rounded-xl bg-neutral-50 p-3 text-xs leading-relaxed text-neutral-800">
                  <p>{askResult.answer}</p>
                  {askResult.cited_pool_ids.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {askResult.cited_pool_ids.map((cid) => (
                        <button
                          key={cid}
                          type="button"
                          onClick={() => setSelectedPoolId(cid)}
                          className="rounded bg-acid px-1.5 py-0.5 font-mono text-[11px] font-semibold text-neutral-950"
                        >
                          Pool {cid.slice(0, 8)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Decision Log (FR-S4) */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-neutral-600">
                Decision Log ({decisions.length})
              </h3>
              <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto pr-1">
                {decisions.map((dec) => {
                  const isPass = dec.kind === "formed" || dec.kind === "booked";
                  const expanded = expandedDecisionId === dec.id;
                  const linkedPool = dec.poolId
                    ? poolById.get(dec.poolId)
                    : undefined;

                  return (
                    <div
                      key={dec.id}
                      className="rounded-xl border border-neutral-200 p-3 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDecisionId(expanded ? null : dec.id)
                        }
                        className="flex w-full items-start justify-between gap-2 text-left"
                      >
                        <div className="flex items-start gap-2">
                          {isPass ? (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                          ) : (
                            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                          )}
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                              <span className="uppercase">{dec.kind}</span>
                              <span>·</span>
                              <span>
                                {dec.riderNames?.join(", ") || "Station event"}
                              </span>
                              {dec.isSimulated && <SimulatedBadge />}
                            </div>
                            <p className="mt-0.5 text-neutral-600">{dec.reason}</p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-neutral-400">
                          {istHms(dec.createdAt)}
                        </span>
                      </button>

                      {expanded && (
                        <div className="mt-2.5 space-y-2 border-t border-neutral-100 pt-2 text-[11px] text-neutral-700">
                          <div className="flex flex-wrap gap-2 font-mono">
                            {Object.entries(dec.numbers || {}).map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded bg-neutral-100 px-1.5 py-0.5"
                              >
                                {k}: {String(v)}
                              </span>
                            ))}
                          </div>
                          {linkedPool && (
                            <div className="space-y-2 rounded-lg bg-neutral-50 p-2">
                              <div className="font-semibold">
                                Trip Receipt · Pool {linkedPool.id.slice(0, 8)}
                              </div>
                              {linkedPool.platePhotoPath && (
                                <SignedPhoto
                                  path={linkedPool.platePhotoPath}
                                  alt="Plate photo"
                                  className="h-20 w-auto"
                                />
                              )}
                              {linkedPool.meterPhotoPath && (
                                <SignedPhoto
                                  path={linkedPool.meterPhotoPath}
                                  alt="Meter photo"
                                  className="h-20 w-auto"
                                />
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Crowd Stand Snapshot & End-of-day Report (FR-S7 & FR-S8) */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-squircle border border-neutral-200 bg-white p-4">
                <h4 className="text-xs font-semibold uppercase text-neutral-500">
                  Auto-Stand Crowd Check
                </h4>
                <div className="mt-2 flex flex-col gap-2">
                  <label className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-neutral-900 px-3 text-xs font-medium">
                    <Camera className="h-3.5 w-3.5" />
                    <span>{crowdBusy ? "Analyzing…" : "Upload Stand Photo"}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleCrowdPhoto(f);
                      }}
                    />
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      value={manualDemand}
                      onChange={(e) =>
                        setManualDemand(e.target.value as DemandLevel)
                      }
                      className="min-h-[38px] flex-1 rounded-xl border border-neutral-300 px-2 text-xs"
                    >
                      <option value="high">High surge</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                    <button
                      type="button"
                      disabled={crowdBusy}
                      onClick={handleManualCrowd}
                      className="min-h-[38px] rounded-xl bg-neutral-950 px-3 text-xs font-semibold text-acid"
                    >
                      Log
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-squircle border border-neutral-200 bg-white p-4">
                <h4 className="text-xs font-semibold uppercase text-neutral-500">
                  End-of-Day Report
                </h4>
                <button
                  type="button"
                  disabled={reportBusy}
                  onClick={handleReport}
                  className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border-2 border-neutral-950 bg-acid px-3 text-xs font-semibold text-neutral-950"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{reportBusy ? "Writing…" : "Generate Summary"}</span>
                </button>
              </div>
            </div>

            {reportText && (
              <div className="whitespace-pre-wrap rounded-squircle border border-neutral-200 bg-neutral-50 p-4 text-xs leading-relaxed text-neutral-800">
                {reportText}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
