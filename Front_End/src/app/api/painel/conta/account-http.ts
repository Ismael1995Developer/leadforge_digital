/**
 * Feature-076.6 — proteção comum das rotas da segurança da conta
 * (`/api/painel/conta/identidades/*` e o desligamento do 2FA): JSON, `Origin`
 * conhecida e nada cross-site (CSRF), a mesma régua das rotas de assinatura.
 */

import { NextResponse, type NextRequest } from "next/server";

import { configuredAppOrigins } from "@backend/lib/public-origin";
import {
  assertSameOriginJson,
  RequestGuardError,
} from "@backend/lib/saas-billing/request-guard";

export const ACCOUNT_NO_STORE = { "Cache-Control": "no-store" } as const;

/** `null` quando a requisição passa; senão a resposta 403 pronta. */
export function refuseCrossSiteAccountRequest(
  req: NextRequest,
): NextResponse | null {
  try {
    assertSameOriginJson({
      contentType: req.headers.get("content-type"),
      origin: req.headers.get("origin"),
      secFetchSite: req.headers.get("sec-fetch-site"),
      allowedOrigins: configuredAppOrigins(),
      allowLoopback: process.env.NODE_ENV !== "production",
    });
    return null;
  } catch (error) {
    if (error instanceof RequestGuardError) {
      return NextResponse.json(
        { error: "Requisição recusada." },
        { status: 403, headers: ACCOUNT_NO_STORE },
      );
    }
    throw error;
  }
}
