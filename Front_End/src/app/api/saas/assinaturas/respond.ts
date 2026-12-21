import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { configuredAppOrigins } from "@backend/lib/public-origin";
import {
  assertSameOriginJson,
  RequestGuardError,
} from "@backend/lib/saas-billing/request-guard";
import { describeBillingError } from "@backend/lib/saas-billing/self-service";
import { RegistrationDataPendingError } from "@backend/lib/saas-signup/registration-data";

const NO_STORE = { "Cache-Control": "no-store" };

export function ok(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** CSRF: corpo JSON, `Origin` conhecida e nenhum pedido cross-site. */
export function guardMutation(req: NextRequest): void {
  assertSameOriginJson({
    contentType: req.headers.get("content-type"),
    origin: req.headers.get("origin"),
    secFetchSite: req.headers.get("sec-fetch-site"),
    allowedOrigins: configuredAppOrigins(),
    allowLoopback: process.env.NODE_ENV !== "production",
  });
}

/** Bug-030: 429 diz quando tentar de novo (a tela respeita). */
function retryAfterHeader(error: unknown): Record<string, string> {
  const seconds =
    error && typeof error === "object" && "retryAfterSeconds" in error
      ? Number((error as { retryAfterSeconds?: number }).retryAfterSeconds)
      : NaN;
  return Number.isFinite(seconds) && seconds > 0
    ? { "Retry-After": String(Math.ceil(seconds)) }
    : {};
}

export function billingResponse(error: unknown): NextResponse {
  if (error instanceof RequestGuardError) {
    return NextResponse.json(
      { error: error.message, code: "REQUEST_REFUSED" },
      { status: 403, headers: NO_STORE },
    );
  }
  // Feature-077: conta do teste pelo Google sem os dados obrigatórios.
  if (error instanceof RegistrationDataPendingError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        missingFields: error.missingFields,
      },
      { status: 409, headers: NO_STORE },
    );
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: "Revise os dados e tente de novo.", code: "INVALID_INPUT" },
      { status: 400, headers: NO_STORE },
    );
  }
  const described = describeBillingError(error);
  if (described) {
    return NextResponse.json(described.body, {
      status: described.status,
      headers: { ...NO_STORE, ...retryAfterHeader(error) },
    });
  }
  const status =
    error instanceof Error && "status" in error
      ? Number((error as { status?: number }).status)
      : 500;
  if (status === 401 || status === 403) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Acesso negado" },
      { status, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    { error: "Não foi possível concluir a operação." },
    { status: 500, headers: NO_STORE },
  );
}
