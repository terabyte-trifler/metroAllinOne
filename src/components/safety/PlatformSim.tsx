"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Pause, RotateCcw, Train, Upload, Video } from "lucide-react";
import type { SafetyObservation, SafetySource } from "@/lib/safety";

interface PlatformSimProps {
  source: SafetySource;
  running: boolean;
  onToggleRunning: (next: boolean) => void;
  onDemoFrame: (obs: SafetyObservation, evidenceJpeg: string) => void;
  onCameraFrame: (imageJpeg: string) => void;
}

export function PlatformSim({
  source,
  running,
  onToggleRunning,
  onDemoFrame,
  onCameraFrame,
}: PlatformSimProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [crossLine, setCrossLine] = useState(false);
  const [onTrack, setOnTrack] = useState(false);
  const [inGap, setInGap] = useState(false);
  const [bagOnTrack, setBagOnTrack] = useState(false);
  const [fallen, setFallen] = useState(false);
  const [crowdSurge, setCrowdSurge] = useState(false);
  // "arriving" = moving train (danger at the edge); "stopped" = doors open, boarding
  const [trainMode, setTrainMode] = useState<"none" | "arriving" | "stopped">("none");
  const trainHere = trainMode !== "none";

  const stateRef = useRef({
    crossLine,
    onTrack,
    inGap,
    bagOnTrack,
    fallen,
    crowdSurge,
    trainHere,
    trainMode,
  });
  stateRef.current = {
    crossLine,
    onTrack,
    inGap,
    bagOnTrack,
    fallen,
    crowdSurge,
    trainHere,
    trainMode,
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

  // Demo Canvas Renderer (30 fps animation + 1 s observation emit)
  useEffect(() => {
    if (source !== "demo") return;
    let animId = 0;
    let frameTick = 0;

    const render = () => {
      frameTick += 1;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        const w = canvas.width;
        const h = canvas.height;
        const st = stateRef.current;

        // Track bed (top 36%)
        ctx.fillStyle = "#1f2937";
        ctx.fillRect(0, 0, w, h * 0.36);

        // Rails & sleepers
        ctx.strokeStyle = "#4b5563";
        ctx.lineWidth = 2;
        for (let x = 10; x < w; x += 24) {
          ctx.beginPath();
          ctx.moveTo(x, 16);
          ctx.lineTo(x, h * 0.32);
          ctx.stroke();
        }
        ctx.strokeStyle = "#9ca3af";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, 28);
        ctx.lineTo(w, 28);
        ctx.moveTo(0, h * 0.27);
        ctx.lineTo(w, h * 0.27);
        ctx.stroke();

        // Train if present
        if (st.trainHere) {
          ctx.fillStyle = "#e4007c";
          ctx.fillRect(24, 14, w - 48, h * 0.26);
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 12px sans-serif";
          ctx.fillText("PUNE METRO TRAIN AT PLATFORM", 42, 46);
        }

        // Bag/object on track
        if (st.bagOnTrack) {
          ctx.fillStyle = "#f59e0b";
          ctx.fillRect(w * 0.55, 36, 22, 16);
          ctx.fillStyle = "#ffffff";
          ctx.font = "10px sans-serif";
          ctx.fillText("BAG", w * 0.55 - 1, 64);
        }

        // Person on track (separate track ID T1 per FR-F3)
        if (st.onTrack) {
          ctx.fillStyle = "#ef4444";
          ctx.beginPath();
          ctx.arc(w * 0.35, 48, 10, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 10px sans-serif";
          ctx.fillText("T1", w * 0.35 - 6, 52);
        }

        // Person slipped into the platform–train gap (G1)
        if (st.inGap) {
          ctx.fillStyle = "#dc2626";
          ctx.beginPath();
          ctx.arc(w * 0.62, h * 0.33, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 9px sans-serif";
          ctx.fillText("G1", w * 0.62 - 6, h * 0.33 + 3);
        }

        // Concrete platform (bottom 64%)
        ctx.fillStyle = "#f3f4f6";
        ctx.fillRect(0, h * 0.36, w, h * 0.64);

        // Platform edge coping
        ctx.fillStyle = "#9ca3af";
        ctx.fillRect(0, h * 0.36, w, 6);

        // Yellow tactile safety line (y = 0.48 * h)
        const yellowY = h * 0.48;
        ctx.fillStyle = "#facc15";
        ctx.fillRect(0, yellowY, w, 7);

        // Safe commuters (P2..Pn)
        const count = st.crowdSurge ? 26 : 7;
        for (let i = 0; i < count; i++) {
          const px =
            45 +
            ((i * 73 + Math.sin(frameTick * 0.03 + i) * 14) % (w - 90));
          const py = st.crowdSurge
            ? yellowY + 14 + (i % 4) * 24
            : yellowY + 34 + (i % 3) * 32;
          ctx.fillStyle = "#111827";
          ctx.beginPath();
          ctx.arc(px, py, 8, 0, Math.PI * 2);
          ctx.fill();
          if (i < 6) {
            ctx.fillStyle = "#ffffff";
            ctx.font = "9px sans-serif";
            ctx.fillText(`P${i + 2}`, px - 5, py + 3);
          }
        }

        // Edge-breaching commuter P1
        if (st.crossLine) {
          const bx = w * 0.42 + Math.sin(frameTick * 0.05) * 6;
          const by = h * 0.42; // between edge (0.36) and yellow line (0.48)
          ctx.fillStyle = "#dc2626";
          ctx.beginPath();
          ctx.arc(bx, by, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 9px sans-serif";
          ctx.fillText("P1", bx - 5, by + 3);
        }

        // Fallen person on platform
        if (st.fallen) {
          ctx.fillStyle = "#dc2626";
          ctx.fillRect(w * 0.68, yellowY + 46, 30, 12);
          ctx.fillStyle = "#991b1b";
          ctx.font = "bold 10px sans-serif";
          ctx.fillText("FALL (P8)", w * 0.66, yellowY + 72);
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [source]);

  // Frame dispatch interval (1 s demo, 4 s camera/upload per §10.2)
  useEffect(() => {
    if (!running) return;

    if (source === "demo") {
      const timer = setInterval(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const st = stateRef.current;
        const peopleCount =
          (st.crowdSurge ? 26 : 7) +
          (st.crossLine ? 1 : 0) +
          (st.fallen ? 1 : 0);

        const descParts: string[] = [];
        if (st.onTrack) descParts.push("Person T1 on the track bed");
        if (st.inGap) descParts.push("Person G1 slipped into the platform–train gap");
        if (st.crossLine) descParts.push("Person P1 past the yellow safety line");
        if (st.trainMode === "stopped") descParts.push("Metro train stopped at platform, doors open");
        if (st.trainMode === "arriving") descParts.push("Metro train entering the platform");
        if (st.bagOnTrack) descParts.push("Unattended bag on track");
        if (st.fallen) descParts.push("Passenger fallen on platform");
        if (st.crowdSurge) descParts.push("Platform edge densely crowded");

        const obs: SafetyObservation = {
          peopleCount,
          beyondLine: st.crossLine ? 1 : 0,
          onTrack: st.onTrack ? 1 : 0,
          inGap: st.inGap ? 1 : 0,
          trainPresent: st.trainHere,
          trainConfidence: st.trainHere ? 0.98 : 0,
          trainState:
            st.trainMode === "stopped" ? "stopped" : st.trainMode === "arriving" ? "approaching" : "none",
          objectOnTrack: st.bagOnTrack,
          fall: st.fallen,
          overcrowded: st.crowdSurge,
          description:
            descParts.length > 0
              ? `${descParts.join("; ")}.`
              : `${peopleCount} passengers waiting safely behind the yellow line.`,
          personIds: st.crossLine ? ["P1"] : [],
          trackIds: st.onTrack ? ["T1"] : [],
        };
        const jpeg = canvas.toDataURL("image/jpeg", 0.55);
        onDemoFrame(obs, jpeg);
      }, 1_000);
      return () => clearInterval(timer);
    }

    // Camera or Uploaded Video -> every 4 s (§5.6 FR-F2)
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
              ? "Platform Safety Simulator (1 fps rule check)"
              : source === "camera"
                ? "Live Webcam Feed (Gemini Vision every 4 s)"
                : "Uploaded CCTV Footage (Gemini Vision every 4 s)"}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onToggleRunning(!running)}
          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold ${
            running
              ? "border-rose-400 bg-rose-50 text-rose-900"
              : "border-neutral-950 bg-acid text-neutral-950"
          }`}
        >
          {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span>{running ? "Pause Monitor" : "Start Monitor"}</span>
        </button>
      </div>

      {source === "demo" ? (
        <canvas
          ref={canvasRef}
          width={640}
          height={260}
          className="w-full rounded-xl border border-neutral-300 bg-neutral-900"
        />
      ) : (
        <div className="space-y-2">
          <video
            ref={videoRef}
            controls={source === "upload"}
            muted
            playsInline
            className="max-h-[280px] w-full rounded-xl border border-neutral-300 bg-black"
          />
          {source === "upload" && (
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-300 bg-neutral-50 px-3 text-xs font-medium">
              <Upload className="h-3.5 w-3.5" />
              <span>Choose video file</span>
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

      {/* Stage an event buttons for Demo mode (FR-F3) */}
      {source === "demo" && (
        <div className="space-y-2 border-t border-neutral-100 pt-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
            Stage a platform event (confirms after 3 consecutive frames):
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCrossLine((v) => !v)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-medium ${
                crossLine
                  ? "border-amber-600 bg-amber-100 text-amber-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              Cross yellow line (P1)
            </button>
            <button
              type="button"
              onClick={() => setTrainMode((m) => (m === "arriving" ? "none" : "arriving"))}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-3 text-xs font-medium ${
                trainMode === "arriving"
                  ? "border-red-600 bg-red-100 text-red-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              <Train className="h-3.5 w-3.5" />
              <span>Train arriving</span>
            </button>
            <button
              type="button"
              onClick={() => setTrainMode((m) => (m === "stopped" ? "none" : "stopped"))}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-3 text-xs font-medium ${
                trainMode === "stopped"
                  ? "border-pink-600 bg-pink-100 text-pink-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              <Train className="h-3.5 w-3.5" />
              <span>Train stopped (doors open)</span>
            </button>
            <button
              type="button"
              onClick={() => setOnTrack((v) => !v)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-medium ${
                onTrack
                  ? "border-rose-600 bg-rose-100 text-rose-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              Person on track (T1)
            </button>
            <button
              type="button"
              onClick={() => setInGap((v) => !v)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-medium ${
                inGap
                  ? "border-red-700 bg-red-100 text-red-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              Person in gap (G1)
            </button>
            <button
              type="button"
              onClick={() => setBagOnTrack((v) => !v)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-medium ${
                bagOnTrack
                  ? "border-amber-600 bg-amber-100 text-amber-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              Bag on track
            </button>
            <button
              type="button"
              onClick={() => setFallen((v) => !v)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-medium ${
                fallen
                  ? "border-rose-600 bg-rose-100 text-rose-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              Fall
            </button>
            <button
              type="button"
              onClick={() => setCrowdSurge((v) => !v)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-medium ${
                crowdSurge
                  ? "border-amber-600 bg-amber-100 text-amber-950"
                  : "border-neutral-300 bg-white"
              }`}
            >
              Crowd surge
            </button>
            <button
              type="button"
              onClick={() => {
                setCrossLine(false);
                setOnTrack(false);
                setInGap(false);
                setBagOnTrack(false);
                setFallen(false);
                setCrowdSurge(false);
                setTrainMode("none");
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-neutral-300 bg-neutral-50 px-3 text-xs font-medium"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Clear scene</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
