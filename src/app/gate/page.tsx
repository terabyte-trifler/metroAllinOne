"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, DoorOpen, Loader2, Lock, Volume2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { GateSim } from "@/components/gate/GateSim";
import { useStationId } from "@/lib/client-session";
import { authedFetch, ensureOperator, hasOperatorClaim } from "@/lib/firebase-client";
import type {
  GateObservation,
  GateSource,
  GateState,
} from "@/lib/gate-flow";
import { istHms } from "@/lib/geo";
import { playSpokenConfirmation } from "@/lib/media";
import { getStationById } from "@/lib/metro-stations";
import type { Language } from "@/lib/types";

export default function ExitGateCounterPage() {
  const [stationId] = useStationId();
  const station = getStationById(stationId)!;

  const [isOp, setIsOp] = useState<boolean | null>(null);
  const [passcode, setPasscode] = useState("");
  const [loginErr, setLoginErr] = useState<string | null>(null);

  const [source, setSource] = useState<GateSource>("demo");
  const [running, setRunning] = useState(false);
  const [gateState, setGateState] = useState<GateState | null>(null);
  const [tableView, setTableView] = useState(false);
  const [previewLang, setPreviewLang] = useState<Language>("Marathi");
  const [notifyBusy, setNotifyBusy] = useState(false);

  useEffect(() => {
    ensureOperator()
      .then((ok) => setIsOp(ok))
      .catch(() => setIsOp(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
    const res = await authedFetch("/api/ops/login", {
      method: "POST",
      body: JSON.stringify({ passcode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setLoginErr(data.error || "Invalid passcode");
      return;
    }
    await hasOperatorClaim(true);
    setIsOp(true);
  };

  const handleDemoFrame = useCallback(
    async (obs: GateObservation) => {
      const res = await authedFetch("/api/gate/observe", {
        method: "POST",
        body: JSON.stringify({
          station_id: station.id,
          source: "demo",
          observation: obs,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setGateState(data.state);
      }
    },
    [station.id]
  );

  const handleCameraFrame = useCallback(
    async (image: string) => {
      const res = await authedFetch("/api/gate/observe", {
        method: "POST",
        body: JSON.stringify({
          station_id: station.id,
          source,
          image,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setGateState(data.state);
      }
    },
    [station.id, source]
  );

  const handleManualNotify = async () => {
    setNotifyBusy(true);
    try {
      const res = await authedFetch("/api/gate/notify", {
        method: "POST",
        body: JSON.stringify({
          station_id: station.id,
          simulated: source === "demo",
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setGateState(data.state);
      }
    } finally {
      setNotifyBusy(false);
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
          className="mx-auto max-w-md space-y-4 rounded-squircle border-2 border-neutral-950 bg-white p-6"
        >
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-acid">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-medium tracking-brand">
            Exit-Gate Counter Login
          </h1>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Operator passcode"
            className="min-h-[48px] w-full rounded-xl border border-neutral-300 px-3.5 text-base"
          />
          {loginErr && <p className="text-xs text-rose-600">{loginErr}</p>}
          <button
            type="submit"
            className="min-h-[48px] w-full rounded-xl border-2 border-neutral-950 bg-acid text-sm font-semibold"
          >
            Unlock Exit-Gate Console
          </button>
        </form>
      </AppShell>
    );
  }

  const maxExits = Math.max(
    10,
    ...(gateState?.series.map((s) => s.exits) || [10])
  );
  const previewMsg =
    gateState?.previewMessages?.[previewLang] ||
    `${station.name} मेट्रो वर गर्दी: पुढच्या 10 मिनिटांत प्रवाशांना रिक्षा हवी आहे. एक्झिट गेट स्टँडवर या.`;

  return (
    <AppShell wide>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <DoorOpen className="h-5 w-5" />
              <h1 className="text-2xl font-medium tracking-brand">
                Exit-Gate Passenger Counter · {station.name}
              </h1>
              {source === "demo" && <SimulatedBadge />}
            </div>
            <p className="text-xs text-neutral-600">
              Counts exiting commuters, predicts 10-minute auto demand (15% mode share + queue + waiting pools), and alerts drivers within 3 km.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full border border-neutral-200 bg-neutral-50 p-1 text-xs font-medium">
              {(["demo", "camera", "upload"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setRunning(false);
                    setSource(s);
                  }}
                  className={`rounded-full px-3 py-1.5 capitalize ${
                    source === s ? "bg-neutral-950 text-acid" : "text-neutral-600"
                  }`}
                >
                  {s === "demo" ? "Demo" : s === "camera" ? "Webcam" : "Upload"}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={notifyBusy}
              onClick={() => void handleManualNotify()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border-2 border-neutral-950 bg-acid px-4 text-xs font-semibold text-neutral-950"
            >
              <BellRing className="h-3.5 w-3.5" />
              <span>{notifyBusy ? "Sending…" : "Notify drivers now"}</span>
            </button>
          </div>
        </div>

        {/* 5 Metric Tiles (FR-G4) */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <div className="rounded-2xl border border-neutral-200 bg-white p-4">
            <div className="text-[11px] uppercase text-neutral-500">
              Leaving (last min)
            </div>
            <div className="mt-1 flex items-center gap-2 text-2xl font-bold">
              <span>{gateState?.exitsLastMin ?? 0}</span>
              {gateState?.surge && (
                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-900">
                  Train surge
                </span>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-neutral-950 bg-acid/40 p-4">
            <div className="text-[11px] uppercase text-neutral-700">
              Expected auto riders (10m)
            </div>
            <div className="mt-1 text-2xl font-bold">
              {gateState?.expectedRiders10 ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-white p-4">
            <div className="text-[11px] uppercase text-neutral-500">
              Autos at stand
            </div>
            <div className="mt-1 text-2xl font-bold">
              {gateState?.autosWaiting ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-white p-4">
            <div className="text-[11px] uppercase text-neutral-500">
              Demand Level
            </div>
            <div className="mt-1 flex items-center gap-2 text-xl font-bold uppercase">
              <span
                className={`h-3 w-3 rounded-full ${
                  gateState?.demand === "high"
                    ? "bg-rose-600"
                    : gateState?.demand === "medium"
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                }`}
              />
              {gateState?.demand || "low"}
            </div>
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-white p-4">
            <div className="text-[11px] uppercase text-neutral-500">Last Alert</div>
            <div className="mt-1 font-mono text-sm font-semibold">
              {gateState?.lastAlertAt ? istHms(gateState.lastAlertAt) : "None yet"}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 7 cols: GateSim + 30-min Per-Minute Chart */}
          <div className="space-y-5 lg:col-span-7">
            <GateSim
              source={source}
              running={running}
              onToggleRunning={setRunning}
              onDemoFrame={handleDemoFrame}
              onCameraFrame={handleCameraFrame}
            />

            {/* Per-minute Chart (last 30 min, single series #2a78d6 + table view per FR-G4 & §4.4) */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-medium tracking-brand">
                    Passenger Exits per Minute (Last 30 Min)
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Rolling 5-min rate: {gateState?.exitsPerMin ?? 0} people/min
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTableView((v) => !v)}
                  className="min-h-[36px] rounded-xl border border-neutral-300 bg-neutral-50 px-3 text-xs font-medium"
                >
                  {tableView ? "Chart view" : "Table view"}
                </button>
              </div>

              {tableView ? (
                <div className="mt-4 max-h-56 overflow-y-auto rounded-xl border border-neutral-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-neutral-50 text-neutral-600">
                      <tr>
                        <th className="px-3 py-2">Minute (IST)</th>
                        <th className="px-3 py-2">Exits</th>
                        <th className="px-3 py-2">Entries</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {(gateState?.series || []).map((pt) => (
                        <tr key={pt.epochMinute}>
                          <td className="px-3 py-1.5 font-mono">{pt.timeIst}</td>
                          <td className="px-3 py-1.5 font-semibold">{pt.exits}</td>
                          <td className="px-3 py-1.5">{pt.entries}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="mt-5 flex h-40 items-end justify-between gap-1 pt-4">
                  {(gateState?.series || []).map((pt, idx) => {
                    const heightPct = Math.max(
                      4,
                      Math.round((pt.exits / maxExits) * 100)
                    );
                    return (
                      <div
                        key={pt.epochMinute}
                        className="group relative flex h-full flex-1 flex-col items-center justify-end"
                      >
                        <div className="pointer-events-none absolute -top-7 z-10 hidden whitespace-nowrap rounded bg-neutral-950 px-1.5 py-0.5 text-[10px] text-white group-hover:block">
                          {pt.timeIst} · {pt.exits} exits
                        </div>
                        <div
                          className="w-full max-w-[20px] rounded-t-[4px]"
                          style={{
                            height: `${heightPct}%`,
                            backgroundColor: "#2a78d6",
                          }}
                        />
                        {idx % 5 === 0 && (
                          <span className="mt-1 font-mono text-[9px] text-neutral-500">
                            {pt.timeIst}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right 5 cols: Driver Alert Preview + How Estimate Works */}
          <div className="space-y-5 lg:col-span-5">
            <div className="rounded-squircle border-2 border-neutral-950 bg-amber-50/70 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-900">
                  What Nearby Drivers See (≤ 3 km)
                </h2>
                <div className="inline-flex rounded-full border border-neutral-300 bg-white p-0.5 text-xs">
                  {(["Marathi", "Hindi", "English"] as Language[]).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setPreviewLang(l)}
                      className={`rounded-full px-2.5 py-0.5 font-medium ${
                        previewLang === l ? "bg-neutral-950 text-acid" : ""
                      }`}
                    >
                      {l === "Marathi" ? "मरा" : l === "Hindi" ? "हिं" : "EN"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 rounded-2xl border border-neutral-200 bg-white p-4">
                <p className="text-sm font-medium text-neutral-900">
                  {previewMsg}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void playSpokenConfirmation(previewMsg, previewLang)
                  }
                  className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-900 px-3 text-xs font-medium hover:bg-neutral-50"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Hear spoken alert</span>
                </button>
              </div>
            </div>

            <div className="rounded-squircle border border-neutral-200 bg-white p-5 text-xs leading-relaxed text-neutral-700">
              <h3 className="text-sm font-semibold text-neutral-900">
                How the Deterministic Estimate Works
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4">
                <li>
                  <strong>Exits/min:</strong> 5-minute rolling exit sum divided by elapsed minutes; flags a train surge when current minute ≥ 12 and ≥ 2.5× the prior 25-min mean.
                </li>
                <li>
                  <strong>Expected auto riders (10 min):</strong>{" "}
                  <code>round(exitsPerMin × 10 × 0.15 + standQueue + poolWaiting)</code>.
                </li>
                <li>
                  <strong>Stand capacity:</strong> <code>autosWaiting × 2</code> seats.
                </li>
                <li>
                  <strong>Alert rule:</strong> HIGH when expected ≥ 6 and ≥ 1.5× capacity. Auto-notifies drivers within 3 km (5-min cooldown, live numbers refreshed every 30 s).
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
