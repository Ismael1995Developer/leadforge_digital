/**
 * GET /api/public/saas/ofertas/[produto] — oferta comercial PÚBLICA de um
 * produto SaaS (Feature-032.1): planos, preços mensal e anual, limites e
 * recursos, na mesma forma de `getPublicOffer` (Feature-022.3).
 *
 * Rota pública DE PROPÓSITO (sem sessão): a landing do Legispro mora em outro
 * domínio e outro banco e precisa consultar os planos por HTTP. Por isso:
 * - só LEITURA, e só produtos de uma lista fechada;
 * - a resposta já é a forma pública (`toPublicOffer`): sem id interno, sem
 *   snapshot, sem métrica interna, sem dado de organização ou tenant;
 * - sem liberação vigente, sem preço comercial ou versão ilegível devolve 404
 *   `{ indisponivel: true }` — nunca um preço antigo nem inventado;
 * - cache curto no CDN/navegador e limite por IP.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { getClientIp } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { getPublicOffer } from "@backend/lib/saas-catalog/public-offer";
import type { SaasProductKey } from "@backend/lib/saas-catalog/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Produtos cuja oferta é pública. Qualquer outro valor é 404.
 * Feature-075.2: o Flow saiu de venda (decisão do dono, 2026-12-16).
 */
const PUBLIC_PRODUCTS: readonly SaasProductKey[] = ["erp_juridico"];

const RATE_MAX = 60;
const RATE_WINDOW_MS = 60_000;

const CACHE_OK = "public, s-maxage=300, stale-while-revalidate=600";
const NO_STORE = "no-store";
const CACHE_UNKNOWN_TRIAL = "public, s-maxage=30";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ produto: string }> },
) {
  const { produto } = await params;
  if (!PUBLIC_PRODUCTS.includes(produto as SaasProductKey)) {
    return NextResponse.json(
      { error: "Produto não encontrado." },
      { status: 404, headers: { "Cache-Control": CACHE_OK } },
    );
  }

  const limit = rateLimit(
    `saas-oferta-publica:${getClientIp(req)}`,
    RATE_MAX,
    RATE_WINDOW_MS,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Muitas consultas. Tente novamente em instantes." },
      {
        status: 429,
        headers: {
          "Retry-After": String(limit.retryAfterSeconds),
          "Cache-Control": NO_STORE,
        },
      },
    );
  }

  // `getPublicOffer` nunca lança: erro, versão ilegível ou preço de teste → null.
  const offer = await getPublicOffer(prisma, produto as SaasProductKey);
  if (!offer) {
    return NextResponse.json(
      { indisponivel: true },
      // Curto: a liberação pode entrar a qualquer momento.
      { status: 404, headers: { "Cache-Control": "public, s-maxage=30" } },
    );
  }
  // Feature-074.1: sem a política lida, o estado do teste é `unknown`; cache
  // curto para a página voltar a afirmar o teste assim que a leitura voltar.
  return NextResponse.json(offer, {
    headers: {
      "Cache-Control":
        offer.trialStatus === "unknown" ? CACHE_UNKNOWN_TRIAL : CACHE_OK,
    },
  });
}
