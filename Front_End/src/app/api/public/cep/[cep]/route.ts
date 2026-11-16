/**
 * GET /api/public/cep/[cep] — endereço pelo CEP (Feature-036).
 *
 * Rota pública DE PROPÓSITO: o checkout e o cadastro preenchem o endereço
 * antes de existir sessão. Pelo servidor (e não do navegador) para não
 * depender de CORS/CSP de terceiros e para ter fallback (ViaCEP → BrasilAPI,
 * `lookupCep`). Só aceita 8 dígitos, tem limite por IP e nunca loga o CEP.
 *
 * Respostas: 200 `{ status: "ok", address }`; 404 `{ status: "not_found" }`
 * (CEP que não existe); 503 `{ status: "unavailable" }` (provedores fora: a
 * tela deixa preencher à mão); 400 formato; 429 limite.
 */

import { NextRequest, NextResponse } from "next/server";
import { trustedClientIp } from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { lookupCep } from "@backend/lib/cep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_MAX = 30;
const RATE_WINDOW_MS = 60_000;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ cep: string }> },
) {
  const { cep } = await params;
  const digits = (cep ?? "").replace(/\D/g, "");
  if (!/^\d{8}$/.test(digits) || digits !== cep.replace(/-/g, "")) {
    return NextResponse.json(
      { status: "invalid" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const limit = await consumeSharedRateLimit(
    `cep:${trustedClientIp(req)}`,
    RATE_MAX,
    RATE_WINDOW_MS,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { status: "rate_limited" },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(
            Math.max(1, Math.ceil(limit.retryAfterSeconds)),
          ),
        },
      },
    );
  }
  const result = await lookupCep(digits);
  const status =
    result.status === "ok" ? 200 : result.status === "not_found" ? 404 : 503;
  return NextResponse.json(result, {
    status,
    headers: {
      "Cache-Control":
        result.status === "ok"
          ? "public, s-maxage=86400, stale-while-revalidate=604800"
          : "no-store",
    },
  });
}
