/**
 * POST /api/cron/provedores-operacoes — executor das operações em providers
 * (Provider Framework, PR 5A.7). Atende só as operações marcadas API das
 * plataformas listadas em `PROVIDER_OPERATIONS_ENABLED` (vazia = não faz
 * nada). Claim com lease, chamada externa FORA de transação, resultado com CAS.
 * Orçamento de 45 s por rodada; idempotente: rodar duas vezes seguidas, ou duas
 * instâncias ao mesmo tempo, nunca repete uma chamada.
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo). Nunca devolve payload nem id de conta: só contagens.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { BILLING_SPACES } from "@backend/lib/cobranca";
import {
  EXECUTOR_BUDGET_MS,
  runProviderExecutor,
  type ExecutorResult,
} from "@backend/lib/provedores/executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Rotina desativada: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    // Um orçamento só para a rodada inteira, repartido entre os espaços.
    const startedAt = Date.now();
    const results: ExecutorResult[] = [];
    for (const space of BILLING_SPACES) {
      const left = EXECUTOR_BUDGET_MS - (Date.now() - startedAt);
      if (left <= 0) break;
      results.push(await runProviderExecutor({ space, budgetMs: left }));
    }
    const sum = (
      key:
        | "applied"
        | "retried"
        | "escalated"
        | "outcomeUnknown"
        | "recoveredExpiredLeases"
        | "verified"
        | "stale",
    ) => results.reduce((total, r) => total + r[key], 0);

    return NextResponse.json({
      ok: true,
      applied: sum("applied"),
      retried: sum("retried"),
      escalated: sum("escalated"),
      outcomeUnknown: sum("outcomeUnknown"),
      recoveredExpiredLeases: sum("recoveredExpiredLeases"),
      verified: sum("verified"),
      stale: sum("stale"),
      partial: results.length < BILLING_SPACES.length,
      results,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
