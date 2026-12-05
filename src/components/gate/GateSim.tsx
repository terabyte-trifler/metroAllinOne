"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Train, Upload, Video } from "lucide-react";
import type { GateObservation, GateSource } from "@/lib/gate-flow";

interface PersonDot {
  x: number;
  y: number;
  vy: number; // > 0 exiting downward, < 0 entering upward
  crossed: boolean;
}

interface GateSimProps {
  source: GateSource;
  running: boolean;
  onToggleRunning: (next: boolean) => void;
  onDemoFrame: (obs: GateObservation) => void;
  onCameraFrame: (imageJpeg: string) => void;
}

export function GateSim({
  source,
  running,
  onToggleRunning,
  onDemoFrame,
  onCameraFrame,
}: GateSimProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [autosWaiting, setAutosWaiting] = useState(0);
  const [standQueue, setStandQueue] = useState(2);

  const peopleRef = useRef<PersonDot[]>([]);
  const secCountersRef = useRef({ exits: 0, entries: 0 });
  const standStateRef = useRef({ autosWaiting, standQueue });
  standStateRef.current = { autosWaiting, standQueue };

  const spawnTrainLoad = (count = 45) => {
    const list = peopleRef.current;
    for (let i = 0; i < count; i++) {
      const gateIdx = i % 7;
      const gx = 68 + gateIdx * 82 + (Math.random() * 16 - 8);
      list.push({
        x: gx,
        y: 18 + Math.random() * 65,
        vy: 1.5 + Math.random() * 1.1,
        crossed: false,
      });
    }
    setStandQueue((q) => Math.min(24, q + Math.round(count * 0.15)));
  };

  // Webcam lifecycle
  useEffect(() => {
    if (source !== "camera") {
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
        streamRef.current = null;
      }
      return;
    }
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: 640, height: 360 } })
      .then((stream) => {
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
        streamRef.current = null;
      }
    };
  }, [source]);

  // Concourse + 7 Fare Gates + Auto Stand Canvas Animation (FR-G3)
  useEffect(() => {
    if (source !== "demo") return;
    let animId = 0;
    let tick = 0;
    let nextBurstAtTick = 48 * 60; // ~48s at 60fps

    const render = () => {
      tick += 1;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        const w = canvas.width;
        const h = canvas.height;
        const gateY = 128;

        // Trickle background passengers + periodic train loads (18–42 every 45–70s per FR-G3)
        if (running) {
          if (tick >= nextBurstAtTick) {
            const burst = 18 + Math.floor(Math.random() * 25);
            spawnTrainLoad(burst);
            nextBurstAtTick = tick + (45 + Math.floor(Math.random() * 26)) * 60;
          } else if (Math.random() < 0.03) {
            const gateIdx = Math.floor(Math.random() * 7);
            const isExit = Math.random() < 0.65;
            peopleRef.current.push({
              x: 68 + gateIdx * 82,
              y: isExit ? 25 : h - 55,
              vy: isExit ? 1.6 : -1.5,
              crossed: false,
            });
          }
        }

        // Concourse floor
        ctx.fillStyle = "#f9fafb";
        ctx.fillRect(0, 0, w, h * 0.76);

        // Street / Auto stand kerb (bottom 24%)
        ctx.fillStyle = "#1f2937";
        ctx.fillRect(0, h * 0.76, w, h * 0.24);

        ctx.fillStyle = "#9ca3af";
        ctx.font = "bold 10px sans-serif";
        ctx.fillText("CONCOURSE (FROM PLATFORMS)", 14, 18);
        ctx.fillStyle = "#facc15";
        ctx.fillText("EXIT-GATE AUTO STAND", 14, h * 0.84);

        // Draw 7 fare gates across gateY
        for (let g = 0; g < 7; g++) {
          const gx = 46 + g * 82;
          ctx.fillStyle = "#111827";
          ctx.fillRect(gx, gateY - 12, 10, 24);
          ctx.fillRect(gx + 34, gateY - 12, 10, 24);
          ctx.strokeStyle = "#10b981";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(gx + 10, gateY);
          ctx.lineTo(gx + 34, gateY);
          ctx.stroke();
        }

        // Update & draw moving passengers
        const kept: PersonDot[] = [];
        for (const p of peopleRef.current) {
          if (running) {
            const prevY = p.y;
            p.y += p.vy;
            if (!p.crossed) {
              if (p.vy > 0 && prevY < gateY && p.y >= gateY) {
                p.crossed = true;
                secCountersRef.current.exits += 1;
              } else if (p.vy < 0 && prevY > gateY && p.y <= gateY) {
                p.crossed = true;
                secCountersRef.current.entries += 1;
              }
            }
          }
          if (p.y > 8 && p.y < h * 0.74) {
            kept.push(p);
            ctx.fillStyle = p.vy > 0 ? "#2563eb" : "#6b7280";
            ctx.beginPath();
            ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        peopleRef.current = kept;

        // Draw waiting autos in bottom strip
        for (let a = 0; a < standStateRef.current.autosWaiting; a++) {
          const ax = w - 60 - a * 52;
          const ay = h * 0.82;
          ctx.fillStyle = "#facc15";
          ctx.fillRect(ax, ay, 38, 20);
          ctx.fillStyle = "#111827";
          ctx.font = "bold 9px sans-serif";
          ctx.fillText("AUTO", ax + 5, ay + 13);
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [source, running]);

  // Emit observations (1 s demo, 4 s camera/upload)
  useEffect(() => {
    if (!running) return;

    if (source === "demo") {
      const timer = setInterval(() => {
        const { exits, entries } = secCountersRef.current;
        secCountersRef.current = { exits: 0, entries: 0 };

        // Slowly drain stand queue when autos are waiting
        setStandQueue((q) =>
          standStateRef.current.autosWaiting > 0 && q > 0 && Math.random() < 0.3
            ? q - 1
            : q
        );

        onDemoFrame({
          exits,
          entries,
          standQueue: standStateRef.current.standQueue,
          autosWaiting: standStateRef.current.autosWaiting,
          description: `${exits} exited, ${entries} entered in last 1s; ${standStateRef.current.autosWaiting} auto(s) at stand.`,
        });
      }, 1_000);
      return () => clearInterval(timer);
    }

    const timer = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      const off = document.createElement("canvas");
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, 1));
      off.width = Math.max(160, Math.round(video.videoWidth * scale));
      off.height = Math.max(120, Math.round(video.videoHeight * scale));
      const ctx = off.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, off.width, off.height);
      onCameraFrame(off.toDataURL("image/jpeg", 0.65));
    }, 4_000);

    return () => clearInterval(timer);
  }, [running, source, onDemoFrame, onCameraFrame]);

  return (
    <div className="space-y-3 rounded-squircle border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Video className="h-4 w-4" />
          <span>
            {source === "demo"
              ? "Exit-Gate Concourse Simulator (7 Fare Gates)"
              : source === "camera"
                ? "Exit-Gate Webcam (Gemini Vision ÷ 2 every 4 s)"
                : "Uploaded Gate Video (Gemini Vision ÷ 2 every 4 s)"}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {source === "demo" && (
            <button
              type="button"
              onClick={() => {
                if (!running) onToggleRunning(true);
                spawnTrainLoad(45);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border-2 border-neutral-950 bg-acid px-3.5 text-xs font-semibold text-neutral-950"
            >
              <Train className="h-3.5 w-3.5" />
              <span>Train arrives now (+45)</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onToggleRunning(!running)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold ${
              running
                ? "border-rose-400 bg-rose-50 text-rose-900"
                : "border-neutral-900 bg-white text-neutral-950"
            }`}
          >
            {running ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>{running ? "Pause" : "Start Counter"}</span>
          </button>
        </div>
      </div>

      {source === "demo" ? (
        <canvas
          ref={canvasRef}
          width={640}
          height={250}
          className="w-full rounded-xl border border-neutral-300 bg-neutral-50"
        />
      ) : (
        <div className="space-y-2">
          <video
            ref={videoRef}
            controls={source === "upload"}
            muted
            playsInline
            className="max-h-[260px] w-full rounded-xl border border-neutral-300 bg-black"
          />
          {source === "upload" && (
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-300 bg-neutral-50 px-3 text-xs font-medium">
              <Upload className="h-3.5 w-3.5" />
              <span>Select gate video</span>
              <input
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && videoRef.current) {
                    videoRef.current.src = URL.createObjectURL(f);
                    void videoRef.current.play().catch(() => {});
                  }
                }}
              />
            </label>
          )}
        </div>
      )}

      {source === "demo" && (
        <div className="flex flex-wrap items-center gap-4 border-t border-neutral-100 pt-2.5 text-xs">
          <label className="flex items-center gap-2 font-medium">
            <span>Autos waiting at stand:</span>
            <input
              type="range"
              min={0}
              max={8}
              value={autosWaiting}
              onChange={(e) => setAutosWaiting(Number(e.target.value))}
              className="accent-neutral-950"
            />
            <span className="w-4 font-bold">{autosWaiting}</span>
          </label>
          <label className="flex items-center gap-2 font-medium">
            <span>Stand queue:</span>
            <input
              type="number"
              min={0}
              max={40}
              value={standQueue}
              onChange={(e) => setStandQueue(Number(e.target.value))}
              className="h-8 w-16 rounded-lg border border-neutral-300 px-2"
            />
          </label>
        </div>
      )}
    </div>
  );
}
