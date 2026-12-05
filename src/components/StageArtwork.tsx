"use client";

export type StageVariant = "pool" | "park" | "list" | "control";

export function StageArtwork({
  variant,
  className = "",
}: {
  variant: StageVariant;
  className?: string;
}) {
  if (variant === "pool") {
    return (
      <svg
        viewBox="0 0 160 88"
        className={`h-20 w-auto ${className}`}
        fill="none"
        aria-hidden="true"
      >
        <rect x="6" y="10" width="148" height="68" rx="16" fill="#fafafa" stroke="#e5e5e5" />
        <path
          d="M24 62 C52 62, 64 26, 98 26 L134 26"
          stroke="#0a0a0a"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M24 62 C56 62, 76 52, 122 52"
          stroke="#e4007c"
          strokeWidth="2.5"
          strokeDasharray="4 4"
          strokeLinecap="round"
        />
        <circle cx="24" cy="62" r="7" fill="#fffb00" stroke="#0a0a0a" strokeWidth="2.5" />
        <circle cx="98" cy="26" r="5.5" fill="#ffffff" stroke="#0a0a0a" strokeWidth="2.5" />
        <circle cx="134" cy="26" r="5.5" fill="#0a0a0a" />
        <circle cx="122" cy="52" r="5.5" fill="#e4007c" />
      </svg>
    );
  }

  if (variant === "park") {
    return (
      <svg
        viewBox="0 0 160 88"
        className={`h-20 w-auto ${className}`}
        fill="none"
        aria-hidden="true"
      >
        <rect x="6" y="10" width="148" height="68" rx="16" fill="#fafafa" stroke="#e5e5e5" />
        <circle
          cx="80"
          cy="44"
          r="26"
          fill="#fffb00"
          fillOpacity="0.35"
          stroke="#0a0a0a"
          strokeWidth="2"
          strokeDasharray="4 3"
        />
        <rect x="66" y="30" width="28" height="28" rx="8" fill="#0a0a0a" />
        <text
          x="80"
          y="50"
          textAnchor="middle"
          fill="#fffb00"
          fontSize="18"
          fontWeight="700"
          fontFamily="sans-serif"
        >
          P
        </text>
      </svg>
    );
  }

  if (variant === "list") {
    return (
      <svg
        viewBox="0 0 160 88"
        className={`h-20 w-auto ${className}`}
        fill="none"
        aria-hidden="true"
      >
        <rect x="6" y="10" width="148" height="68" rx="16" fill="#fafafa" stroke="#e5e5e5" />
        <path d="M36 58 L80 24 L124 58" stroke="#0a0a0a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="52" y="44" width="56" height="22" rx="5" fill="#fffb00" stroke="#0a0a0a" strokeWidth="2" />
        <circle cx="68" cy="55" r="4" fill="#0a0a0a" />
        <circle cx="92" cy="55" r="4" fill="#0a0a0a" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 160 88"
      className={`h-20 w-auto ${className}`}
      fill="none"
      aria-hidden="true"
    >
      <rect x="6" y="10" width="148" height="68" rx="16" fill="#fafafa" stroke="#e5e5e5" />
      <circle cx="38" cy="44" r="9" fill="#22c55e" fillOpacity="0.25" stroke="#16a34a" strokeWidth="2.5" />
      <circle cx="80" cy="44" r="9" fill="#fffb00" stroke="#0a0a0a" strokeWidth="2.5" />
      <circle cx="122" cy="44" r="9" fill="#00a3b4" fillOpacity="0.2" stroke="#00a3b4" strokeWidth="2.5" />
      <line x1="47" y1="44" x2="71" y2="44" stroke="#0a0a0a" strokeWidth="2" />
      <line x1="89" y1="44" x2="113" y2="44" stroke="#0a0a0a" strokeWidth="2" />
    </svg>
  );
}
