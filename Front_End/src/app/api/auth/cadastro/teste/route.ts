import { NextResponse } from "next/server";

import { requireSessionAuth } from "@backend/lib/auth-guard";
import { syncLegisproForOrganization } from "@backend/lib/saas-legispro-bridge/after-provision";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import {
  loadTrialOffice,
  retryTrialOffice,
} from "@backend/lib/saas-signup/trial-office";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Feature-074.3b — estado do escritório do teste do LegisPro, só da própria
 * conta. Fica no Next como as rotas irmãs de `/api/auth/cadastro/*` (sessão
 * do next-auth; o prefixo não é desviado para o Nest).
 *
 * GET: `needs_provision | preparing | ready` e o fim do teste. Só leitura.
 * POST: "Tentar de novo" — chama a ponte e espera (3 vezes a cada 10 min).
 * Nenhum dos dois cria cobrança, muda o teste ou devolve id interno.
 */
export async function GET() {
  if (!publicSignupEnabled()) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }
  try {
    const me = await requireSessionAuth();
    const view = await loadTrialOffice(me.id);
    if (view.stage === "not_trial") {
      return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
    }
    return NextResponse.json(view, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST() {
  if (!publicSignupEnabled()) {
    return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  }
  try {
    const me = await requireSessionAuth();
    const result = await retryTrialOffice(me.id, syncLegisproForOrganization);
    if (result.kind === "rate_limited") {
      return NextResponse.json(
        {
          error:
            "Já tentamos algumas vezes. Aguarde alguns minutos: seu escritório continua sendo preparado.",
        },
        { status: 429 },
      );
    }
    if (result.kind === "not_applicable") {
      return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
    }
    return NextResponse.json(result.view, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  const status =
    error instanceof Error && "status" in error
      ? Number((error as { status?: number }).status)
      : 500;
  if (status === 401 || status === 403) {
    return NextResponse.json({ error: "Acesso negado." }, { status });
  }
  return NextResponse.json(
    { error: "Não foi possível consultar o seu escritório agora." },
    { status: 500 },
  );
}
