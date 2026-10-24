/** GET /api/turnstile — entrega a site key do Turnstile ao login (ou null se desligado). */

import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const siteKey = process.env.TURNSTILE_SITE_KEY || null;
  return NextResponse.json({ siteKey });
}
