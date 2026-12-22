import type { NextConfig } from "next";

/** Sent on every response. No CSP beyond frame-ancestors yet: R2, Google and checkout origins vary. */
export function securityHeaders(production = process.env.NODE_ENV === "production") {
  const headers = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
    // Film capture records with the camera and microphone; nothing else needs device access.
    { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), browsing-topics=()" },
  ];
  if (production) {
    headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  }
  return headers;
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep unpdf/PDF.js out of the App Router bundle (serverless PDF.js, no canvas).
  serverExternalPackages: ["unpdf"],
  experimental: {
    serverActions: {
      // YouTube Studio desktop custom thumbs are 50 MB; 52mb covers multipart fields.
      bodySizeLimit: "52mb",
    },
    proxyClientMaxBodySize: "52mb",
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders() }];
  },
};

export default nextConfig;
