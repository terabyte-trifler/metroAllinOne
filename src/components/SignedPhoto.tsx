"use client";

import { useEffect, useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";
import { authedFetch } from "@/lib/firebase-client";

interface SignedPhotoProps {
  path: string | null | undefined;
  alt: string;
  className?: string;
}

export function SignedPhoto({ path, alt, className = "" }: SignedPhotoProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!path) {
      setUrl(null);
      setFailed(false);
      return;
    }
    if (path.startsWith("data:") || path.startsWith("http")) {
      setUrl(path);
      setFailed(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setFailed(false);

    authedFetch("/api/photos/url", {
      method: "POST",
      body: JSON.stringify({ path }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to sign URL");
        const data = (await res.json()) as { url?: string };
        if (!cancelled) {
          setUrl(data.url || null);
          setFailed(!data.url);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [path]);

  if (!path) return null;

  if (loading) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-neutral-500 ${className}`}
      >
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (failed || !url) {
    return (
      <div
        className={`flex items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-500 ${className}`}
      >
        <ImageOff className="h-4 w-4 shrink-0" />
        <span>Photo unavailable</span>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={alt}
      className={`rounded-xl border border-neutral-200 object-cover ${className}`}
    />
  );
}
