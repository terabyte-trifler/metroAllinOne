import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname),
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
  experimental: {
    // Tree-shake icon imports so each page only bundles the icons it uses.
    optimizePackageImports: ["lucide-react"],
  },
  async headers() {
    return [
      {
        // Static datasets (bus routes/stops, OSM extracts) change only when rebuilt and redeployed.
        source: "/data/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
    ];
  },
};

export default nextConfig;
