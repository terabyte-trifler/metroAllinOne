"use client";

import type maplibregl from "maplibre-gl";

export const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/positron";

const SESSION_STORAGE_KEY = "lastmile.gmt-session.v1";

interface CachedGoogleSession {
  session: string;
  expiryMs: number;
}

export interface BaseMapSetup {
  style: string | maplibregl.StyleSpecification;
  isGoogle: boolean;
  session?: string;
  apiKey?: string;
}

async function getGoogleTilesSession(apiKey: string): Promise<string | null> {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const cached = JSON.parse(raw) as CachedGoogleSession;
      // Valid until 1 h before expiry (§6.16)
      if (cached.session && cached.expiryMs - 3_600_000 > Date.now()) {
        return cached.session;
      }
    }
  } catch {
    // ignore corrupt cache
  }

  try {
    const res = await fetch(
      `https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mapType: "roadmap",
          language: "en-IN",
          region: "IN",
          scale: "scaleFactor2x",
          highDpi: true,
          styles: [
            { featureType: "poi.business", stylers: [{ visibility: "off" }] },
            {
              featureType: "transit.station.bus",
              stylers: [{ visibility: "off" }],
            },
            {
              featureType: "poi",
              elementType: "labels.icon",
              stylers: [{ saturation: -100 }],
            },
          ],
        }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { session?: string; expiry?: string };
    if (!data.session) return null;
    const expirySec = Number(data.expiry || 0);
    const expiryMs =
      expirySec > 0 ? expirySec * 1000 : Date.now() + 12 * 3_600_000;
    try {
      window.localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({ session: data.session, expiryMs })
      );
    } catch {
      // ignore quota error
    }
    return data.session;
  } catch {
    return null;
  }
}

export async function resolveBaseMapStyle(): Promise<BaseMapSetup> {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) {
    return { style: OPENFREEMAP_STYLE, isGoogle: false };
  }

  const session = await getGoogleTilesSession(apiKey);
  if (!session) {
    return { style: OPENFREEMAP_STYLE, isGoogle: false };
  }

  const style: maplibregl.StyleSpecification = {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      "google-roadmap": {
        type: "raster",
        tiles: [
          `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(
            session
          )}&key=${encodeURIComponent(apiKey)}`,
        ],
        tileSize: 256,
        maxzoom: 21,
      },
    },
    layers: [
      {
        id: "google-roadmap-layer",
        type: "raster",
        source: "google-roadmap",
      },
    ],
  };

  return { style, isGoogle: true, session, apiKey };
}

/**
 * Adds required Google logo bottom-left and viewport copyright line (§6.16 & Appendix G),
 * or "© OpenStreetMap contributors (ODbL)" when OpenFreeMap is active.
 */
export function attachMapAttribution(
  map: maplibregl.Map,
  setup: BaseMapSetup
): () => void {
  const container = map.getContainer();
  const overlay = document.createElement("div");
  overlay.className =
    "pointer-events-none absolute inset-x-2 bottom-1.5 z-10 flex items-end justify-between gap-2 text-[10px] text-neutral-700";

  if (!setup.isGoogle || !setup.session || !setup.apiKey) {
    overlay.innerHTML = `<span class="ml-auto rounded bg-white/85 px-1.5 py-0.5 shadow-sm">Map data © OpenStreetMap contributors (ODbL)</span>`;
    container.appendChild(overlay);
    return () => overlay.remove();
  }

  const logoWrap = document.createElement("div");
  logoWrap.className = "rounded bg-white/90 px-1.5 py-0.5 font-semibold tracking-tight text-neutral-800 shadow-sm";
  logoWrap.textContent = "Google";

  const copySpan = document.createElement("div");
  copySpan.className = "rounded bg-white/90 px-1.5 py-0.5 text-right shadow-sm";
  copySpan.textContent = "Map data © Google";

  overlay.appendChild(logoWrap);
  overlay.appendChild(copySpan);
  container.appendChild(overlay);

  let timer: ReturnType<typeof setTimeout> | null = null;

  const updateViewportCopyright = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const bounds = map.getBounds();
        const zoom = Math.round(map.getZoom());
        const url = `https://tile.googleapis.com/tile/v1/viewport?session=${encodeURIComponent(
          setup.session!
        )}&key=${encodeURIComponent(setup.apiKey!)}&zoom=${zoom}&north=${bounds.getNorth()}&south=${bounds.getSouth()}&east=${bounds.getEast()}&west=${bounds.getWest()}`;
        const res = await fetch(url);
        if (res.ok) {
          const data = (await res.json()) as { copyright?: string };
          if (data.copyright) {
            copySpan.textContent = data.copyright;
          }
        }
      } catch {
        // Keep default Google copyright text
      }
    }, 400);
  };

  map.on("moveend", updateViewportCopyright);
  updateViewportCopyright();

  return () => {
    if (timer) clearTimeout(timer);
    map.off("moveend", updateViewportCopyright);
    overlay.remove();
  };
}
