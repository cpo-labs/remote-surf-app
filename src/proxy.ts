import { NextResponse, type NextRequest } from "next/server";

/** Lets the layout pass the nonce on to components with inline scripts. */
export const NONCE_HEADER = "x-nonce";

const MAP_TILES = "https://tile.openstreetmap.org";
const PROFILE_PICTURES = "https://*.googleusercontent.com";

function contentSecurityPolicy(nonce: string): string {
  // React needs eval for its error overlay, but only during development.
  const devOnly = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devOnly}`,
    // Style attributes in the HTML cannot carry a nonce.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${MAP_TILES} ${PROFILE_PICTURES}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * Sends a Content Security Policy with a new nonce for every response. Next.js
 * reads it from the request headers and adds the nonce to its own scripts. The
 * other security headers are static and live in next.config.ts.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = contentSecurityPolicy(nonce);
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  headers.set(NONCE_HEADER, nonce);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

export const config = { matcher: "/((?!_next/static|_next/image).*)" };
