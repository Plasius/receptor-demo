import { NextResponse } from "next/server";
import { handleOfferRequest } from "@/server/offer-request/send";
import { clientIpFrom } from "@/server/signage/player-auth";

/**
 * POST /api/public/offer-request — the order form on example.com (a static site on
 * another origin), so it answers CORS for that site only. No login: see
 * src/server/offer-request/send.ts for the spam guards.
 */

const ALLOWED_ORIGINS = new Set(["https://example.com", "https://www.example.com"]);
if (process.env.NODE_ENV !== "production") ALLOWED_ORIGINS.add("http://localhost:8765");

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  if (!ALLOWED_ORIGINS.has(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: cors(req) });
}

export async function POST(req: Request) {
  const headers = cors(req);
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return NextResponse.json({ ok: false, error: "Nem engedélyezett." }, { status: 403, headers });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "Hibás kérés." }, { status: 400, headers });
  const result = await handleOfferRequest(body, clientIpFrom(req) ?? "unknown");
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers });
  return NextResponse.json({ ok: true }, { headers });
}
