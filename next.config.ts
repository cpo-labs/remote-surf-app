import type { NextConfig } from "next";

/** The Content Security Policy needs a nonce per request, see src/proxy.ts. */
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  // OpenStreetMap refuses map tiles without a referrer, so the origin has to go
  // along. Paths stay private.
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
  // For browsers that do not know frame-ancestors.
  "X-Frame-Options": "DENY",
};

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({
        key,
        value,
      })),
    },
  ],
  // Otherwise `next dev` writes an AGENTS.md into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // The badge would cover the tab bar in the demo.
  devIndicators: process.env.DEMO_MODE === "true" ? false : undefined,
};

export default nextConfig;
