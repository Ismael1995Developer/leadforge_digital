import { NextRequest, NextResponse } from "next/server";
import type { PrismaClient } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { legisproOrganizationForSlug } from "@backend/lib/saas-legispro-bridge/organization";
import { platformSecretValid } from "@backend/lib/saas-legispro-bridge/platform-auth";
import { logWarn } from "@backend/lib/observability/logger";

const NO_STORE = { "Cache-Control": "no-store" };

/** Erro de domínio que já traz o status HTTP (api-errors): 4xx com a mensagem. */
function knownClientError(
  error: unknown,
): { status: number; message: string } | null {
  if (!(error instanceof Error)) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && status >= 400 && status < 500
    ? { status, message: error.message }
    : null;
}

/**
 * Casca comum das rotas de MÁQUINA da ponte Legispro → LeadForge (Feature-041,
 * escrita na 044): segredo `x-platform-secret`, organização do slug `org-<id>`
 * vinculada ao Legispro, teto de chamadas e erro genérico (sem detalhe).
 * Exportada para a rota que devolve status próprio (Feature-077: 400 com os
 * campos a corrigir).
 */
export async function withLegisproOrganization(
  req: NextRequest,
  name: string,
  handle: (organizationId: string) => Promise<NextResponse>,
): Promise<NextResponse> {
  if (!platformSecretValid(req.headers.get("x-platform-secret"))) {
    return NextResponse.json(
      { error: "não autorizado" },
      { status: 401, headers: NO_STORE },
    );
  }
  try {
    const organizationId = await legisproOrganizationForSlug(
      prisma,
      req.nextUrl.searchParams.get("tenantSlug"),
    );
    if (!organizationId) {
      return NextResponse.json(
        { error: "organização não encontrada" },
        { status: 404, headers: NO_STORE },
      );
    }
    const limited = await consumeSharedRateLimit(
      `legispro-${name}:${organizationId}`,
      60,
      60_000,
    );
    if (!limited.ok) {
      return NextResponse.json(
        { error: "muitas solicitações" },
        { status: 429, headers: NO_STORE },
      );
    }
    return await handle(organizationId);
  } catch (error) {
    const known = knownClientError(error);
    if (known) {
      return NextResponse.json(
        { error: known.message },
        { status: known.status, headers: NO_STORE },
      );
    }
    await logWarn({
      scope: "saas.legispro.bridge",
      action: `${name}_failed`,
      message: "Falha ao montar a resposta da ponte do Legispro.",
      metadata: {
        error: error instanceof Error ? error.name : "desconhecido",
      },
    });
    return NextResponse.json(
      { error: "indisponível" },
      { status: 503, headers: NO_STORE },
    );
  }
}

/** Leitura (Feature-041): devolve o que `load` montar para a organização. */
export function legisproReadRoute<T>(
  req: NextRequest,
  name: string,
  load: (db: PrismaClient, organizationId: string) => Promise<T>,
): Promise<NextResponse> {
  return withLegisproOrganization(req, name, async (organizationId) =>
    NextResponse.json(await load(prisma, organizationId), {
      headers: NO_STORE,
    }),
  );
}

/**
 * Escrita (Feature-044): corpo validado pelo `schema` (campo a mais ou
 * inválido = 400, nada gravado) e entregue a `run` com a organização do slug.
 */
export function legisproWriteRoute<S extends z.ZodTypeAny, T>(
  req: NextRequest,
  name: string,
  schema: S,
  run: (
    db: PrismaClient,
    organizationId: string,
    data: z.infer<S>,
  ) => Promise<T>,
): Promise<NextResponse> {
  return withLegisproOrganization(req, name, async (organizationId) => {
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "dados inválidos" },
        { status: 400, headers: NO_STORE },
      );
    }
    return NextResponse.json(await run(prisma, organizationId, parsed.data), {
      headers: NO_STORE,
    });
  });
}
