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
  AlertOctagon,
  Download,
  FileText,
  HelpCircle,
  Loader2,
  Lock,
  ShieldAlert,
  Train,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SimulatedBadge } from "@/components/SimulatedBadge";
import { PlatformSim } from "@/components/safety/PlatformSim";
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
import { getStationById } from "@/lib/metro-stations";
import type {
  SafetyAction,
  SafetyIncident,
  SafetyLiveState,
  SafetyObservation,
  SafetySource,
  SafetyTask,
} from "@/lib/safety";

export default function PlatformSafetyPage() {
  const [stationId] = useStationId();
  const station = getStationById(stationId)!;

  const [isOp, setIsOp] = useState<boolean | null>(null);
  const [passcode, setPasscode] = useState("");
  const [loginErr, setLoginErr] = useState<string | null>(null);

  const [source, setSource] = useState<SafetySource>("demo");
  const [running, setRunning] = useState(false);

  const [liveState, setLiveState] = useState<SafetyLiveState | null>(null);
  const [incidents, setIncidents] = useState<SafetyIncident[]>([]);
  const [tasks, setTasks] = useState<SafetyTask[]>([]);
  const [actions, setActions] = useState<SafetyAction[]>([]);

  const [question, setQuestion] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askAns, setAskAns] = useState<{
    answer: string;
    cited: string[];
  } | null>(null);

  const [reportBusy, setReportBusy] = useState(false);
  const [reportMd, setReportMd] = useState<string | null>(null);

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

  // Live Firestore listeners (§8.7)
  useEffect(() => {
    if (!isOp || !isFirebaseClientConfigured()) return;
    let unsubs: Array<() => void> = [];
    let cancelled = false;

    ensureSignedIn()
      .then(() => {
        if (cancelled) return;
        const db = getClientDb();
        unsubs = [
          onSnapshot(
            query(
              collection(db, "safetyIncidents"),
              where("stationId", "==", station.id),
              orderBy("lastSeenAt", "desc"),
              limit(40)
            ),
            (snap) =>
              setIncidents(
                snap.docs.map((d) => ({
                  ...(d.data() as SafetyIncident),
                  id: d.id,
                }))
              ),
            () => {}
          ),
          onSnapshot(
            query(
              collection(db, "safetyTasks"),
              where("stationId", "==", station.id),
              orderBy("createdAt", "desc"),
              limit(60)
            ),
            (snap) =>
              setTasks(
                snap.docs.map((d) => ({ ...(d.data() as SafetyTask), id: d.id }))
              ),
            () => {}
          ),
          onSnapshot(
            query(
              collection(db, "safetyActions"),
              where("stationId", "==", station.id),
              orderBy("at", "desc"),
              limit(50)
            ),
            (snap) =>
              setActions(
                snap.docs.map((d) => ({
                  ...(d.data() as SafetyAction),
                  id: d.id,
                }))
              ),
            () => {}
          ),
        ];
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      for (const u of unsubs) u();
    };
  }, [isOp, station.id]);

  const handleDemoFrame = useCallback(
    async (obs: SafetyObservation, evidence: string) => {
      const res = await authedFetch("/api/safety/observe", {
        method: "POST",
        body: JSON.stringify({
          station_id: station.id,
          source: "demo",
          observation: obs,
          evidence,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setLiveState(data.state);
      }
    },
    [station.id]
  );

  const handleCameraFrame = useCallback(
    async (image: string) => {
      const res = await authedFetch("/api/safety/observe", {
        method: "POST",
        body: JSON.stringify({
          station_id: station.id,
          source,
          image,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setLiveState(data.state);
      }
    },
    [station.id, source]
  );

  const sendControl = async (action: string) => {
    const res = await authedFetch("/api/safety/control", {
      method: "POST",
      body: JSON.stringify({ station_id: station.id, action, source }),
    });
    if (res.ok) {
      const data = await res.json();
      setLiveState(data.state);
    }
  };

  const updateIncident = async (id: string, action: "acknowledge" | "resolve") => {
    await authedFetch(`/api/safety/incidents/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ action }),
    });
  };

  const toggleTask = async (id: string, done: boolean) => {
    await authedFetch(`/api/safety/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ done }),
    });
  };

  const handleAsk = async () => {
    if (!question.trim()) return;
    setAskBusy(true);
    try {
      const res = await authedFetch("/api/safety/ask", {
        method: "POST",
        body: JSON.stringify({
          station_id: station.id,
          question: question.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setAskAns(data);
      } else {
        setAskAns({ answer: data.error || "Unavailable", cited: [] });
      }
    } finally {
      setAskBusy(false);
    }
  };

  const handleWriteReport = async () => {
    setReportBusy(true);
    try {
      const res = await authedFetch("/api/safety/report", {
        method: "POST",
        body: JSON.stringify({ station_id: station.id }),
      });
      const data = await res.json();
      if (res.ok) setReportMd(data.markdown);
    } finally {
      setReportBusy(false);
    }
  };

  const downloadReport = () => {
    if (!reportMd) return;
    const blob = new Blob([reportMd], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `safety-shift-report-${station.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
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
            Platform Safety Console Login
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
            Unlock Console
          </button>
        </form>
      </AppShell>
    );
  }

  const unackedIncident = incidents.find((i) => i.status === "open");

  return (
    <AppShell wide>
      <div className="space-y-6">
        {/* Header + Source Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-rose-600" />
              <h1 className="text-2xl font-medium tracking-brand">
                Platform Safety Console · {station.name}
              </h1>
            </div>
            <p className="text-xs text-neutral-600">
              CCTV / Simulator → Gemini Vision → Deterministic Streak & Escalation Rule Engine → Numbered Incidents & Tasks.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full border border-neutral-200 bg-neutral-50 p-1 text-xs font-medium">
              {(["demo", "camera", "upload"] as SafetySource[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setRunning(false);
                    setSource(s);
                  }}
                  className={`rounded-full px-3 py-1.5 capitalize ${
                    source === s
                      ? "bg-neutral-950 text-acid"
                      : "text-neutral-600"
                  }`}
                >
                  {s === "demo"
                    ? "Demo Simulator"
                    : s === "camera"
                      ? "Webcam"
                      : "Upload Video"}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void sendControl("force_train")}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium hover:border-neutral-950"
            >
              <Train className="h-3.5 w-3.5" />
              <span>Train Approaching (30s)</span>
            </button>
            <button
              type="button"
              onClick={() => void sendControl("clear_memory")}
              className="min-h-[38px] rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium hover:border-neutral-950"
            >
              Clear Memory
            </button>
          </div>
        </div>

        {/* Unacknowledged Incident Alarm Bar (FR-F7) */}
        {unackedIncident && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-squircle border-2 border-rose-600 bg-rose-50 p-4 text-rose-950">
            <div className="flex items-center gap-3">
              <AlertOctagon className="h-6 w-6 shrink-0 text-rose-600" />
              <div>
                <div className="flex items-center gap-2 font-bold">
                  <span>
                    {unackedIncident.number} · {unackedIncident.severity.toUpperCase()}
                  </span>
                  <span>—</span>
                  <span>{unackedIncident.title}</span>
                  {unackedIncident.isSimulated && <SimulatedBadge />}
                </div>
                <p className="text-xs text-rose-800">
                  {unackedIncident.conditions.join(" · ")}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void updateIncident(unackedIncident.id, "acknowledge")}
              className="min-h-[42px] rounded-xl bg-neutral-950 px-4 text-xs font-semibold text-acid"
            >
              Acknowledge Incident
            </button>
          </div>
        )}

        {/* 4 Status Lamps + "Gemini sees" line (FR-F7) */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">Risk Level</div>
            <div className="mt-1 flex items-center gap-2 text-lg font-bold uppercase">
              <span
                className={`h-3 w-3 rounded-full ${
                  liveState?.risk === "critical"
                    ? "bg-rose-600"
                    : liveState?.risk === "high"
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                }`}
              />
              {liveState?.risk || "clear"}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">Edge Breach</div>
            <div className="mt-1 text-lg font-semibold">
              {liveState?.edgeBreached
                ? `YES (${liveState.beyondLine} past line)`
                : "Clear"}
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">Train</div>
            <div className="mt-1 text-lg font-semibold">
              {!liveState?.trainPresent || liveState.trainState === "none"
                ? "No"
                : liveState.trainState === "stopped"
                  ? "Stopped · doors open"
                  : liveState.trainState === "departing"
                    ? liveState.trainFromMemory
                      ? "Departing (6s memory)"
                      : "Departing"
                    : "Arriving"}
            </div>
            {liveState?.boarding && (
              <div className="mt-0.5 text-xs font-medium text-emerald-700">
                Boarding: edge crossings OK
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-3.5">
            <div className="text-[11px] uppercase text-neutral-500">
              People on Platform
            </div>
            <div className="mt-1 text-lg font-semibold">
              {liveState?.peopleCount ?? 0}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-xs text-neutral-800">
          <strong>Gemini sees:</strong>{" "}
          {liveState?.description || "Start monitoring to analyze platform frames."}
          {liveState && liveState.pendingHazards.length > 0 && (
            <span className="ml-2 font-semibold text-amber-800">
              (Confirming:{" "}
              {liveState.pendingHazards
                .map((p) => `${p.type} ${p.frames}/${p.needed}`)
                .join(", ")}
              )
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 7 cols: Simulator + Incident Timeline */}
          <div className="space-y-5 lg:col-span-7">
            <PlatformSim
              source={source}
              running={running}
              onToggleRunning={(next) => {
                setRunning(next);
                void sendControl(next ? "start" : "stop");
              }}
              onDemoFrame={handleDemoFrame}
              onCameraFrame={handleCameraFrame}
            />

            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-600">
                Incident Timeline ({incidents.length})
              </h2>
              <div className="mt-3 space-y-3">
                {incidents.length === 0 ? (
                  <p className="text-xs text-neutral-500">
                    No confirmed incidents yet at {station.name}.
                  </p>
                ) : (
                  incidents.map((inc) => (
                    <div
                      key={inc.id}
                      className="rounded-2xl border border-neutral-200 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-neutral-950 px-2 py-0.5 font-mono font-bold text-acid">
                            {inc.number}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-bold uppercase ${
                              inc.severity === "critical"
                                ? "bg-rose-100 text-rose-900"
                                : "bg-amber-100 text-amber-900"
                            }`}
                          >
                            {inc.severity}
                          </span>
                          <span className="font-semibold text-neutral-900">
                            {inc.title}
                          </span>
                          {inc.isSimulated && <SimulatedBadge />}
                        </div>
                        <span className="font-mono text-neutral-500">
                          {istHms(inc.createdAt)} · {inc.status}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-3">
                        {inc.evidence && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={inc.evidence}
                            alt={inc.number}
                            className="h-20 w-36 rounded-lg border border-neutral-200 object-cover"
                          />
                        )}
                        <div className="flex-1 space-y-1 text-neutral-700">
                          <p>{inc.conditions.join(" · ")}</p>
                          <p className="text-neutral-500">
                            Confirmed across {inc.frames} frames
                          </p>
                        </div>
                      </div>

                      {inc.status !== "resolved" && (
                        <div className="mt-3 flex gap-2">
                          {inc.status === "open" && (
                            <button
                              type="button"
                              onClick={() =>
                                void updateIncident(inc.id, "acknowledge")
                              }
                              className="min-h-[36px] rounded-xl border border-neutral-900 px-3 font-medium"
                            >
                              Acknowledge
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void updateIncident(inc.id, "resolve")}
                            className="min-h-[36px] rounded-xl bg-neutral-950 px-3 font-semibold text-acid"
                          >
                            Resolve
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right 5 cols: Tasks, Q&A, Shift Report, Action Log */}
          <div className="space-y-5 lg:col-span-5">
            {/* Response Tasks (FR-F6) */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-600">
                Response Tasks ({tasks.filter((t) => !t.done).length} open)
              </h2>
              <div className="mt-3 max-h-60 space-y-2 overflow-y-auto">
                {tasks.map((tk) => (
                  <label
                    key={tk.id}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-neutral-100 bg-neutral-50 p-2.5 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={tk.done}
                      onChange={(e) => void toggleTask(tk.id, e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-neutral-950"
                    />
                    <span className={tk.done ? "line-through text-neutral-400" : ""}>
                      <strong>{tk.incidentNumber}:</strong> {tk.title}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* Ask about this shift (FR-F8) */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <HelpCircle className="h-4 w-4" />
                <span>Ask About This Shift</span>
              </div>
              <div className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="e.g. Which incidents escalated to critical?"
                  className="min-h-[42px] flex-1 rounded-xl border border-neutral-300 px-3 text-xs"
                />
                <button
                  type="button"
                  disabled={askBusy || !question.trim()}
                  onClick={() => void handleAsk()}
                  className="min-h-[42px] rounded-xl bg-neutral-950 px-4 text-xs font-semibold text-acid"
                >
                  {askBusy ? "…" : "Ask"}
                </button>
              </div>
              {askAns && (
                <div className="mt-3 rounded-xl bg-neutral-50 p-3 text-xs">
                  <p>{askAns.answer}</p>
                  {askAns.cited.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[11px]">
                      {askAns.cited.map((c) => (
                        <span key={c} className="rounded bg-acid px-1.5 py-0.5 font-bold">
                          {c}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Shift Report Markdown + Download (FR-F9) */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">Shift Safety Report</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={reportBusy}
                    onClick={() => void handleWriteReport()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border-2 border-neutral-950 bg-acid px-3 text-xs font-semibold"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>{reportBusy ? "Writing…" : "Generate .md"}</span>
                  </button>
                  {reportMd && (
                    <button
                      type="button"
                      onClick={downloadReport}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-neutral-300 px-3 text-xs font-medium"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download</span>
                    </button>
                  )}
                </div>
              </div>
              {reportMd && (
                <pre className="mt-3 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl bg-neutral-50 p-3 font-mono text-[11px] text-neutral-800">
                  {reportMd}
                </pre>
              )}
            </div>

            {/* Action Audit Log */}
            <div className="rounded-squircle border border-neutral-200 bg-white p-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                Action Audit Log ({actions.length})
              </h2>
              <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-xs">
                {actions.map((act) => (
                  <div
                    key={act.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-neutral-50 px-2.5 py-1.5"
                  >
                    <span className="truncate">{act.text}</span>
                    <span className="shrink-0 font-mono text-[10px] text-neutral-400">
                      {istHms(act.at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
