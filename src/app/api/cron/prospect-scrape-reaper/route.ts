/**
 * POST /api/cron/prospect-scrape-reaper — varredura periódica de jobs de
 * scraping travados (worker crashou/container morreu sem chamar
 * .../complete|failed|cancelled). Sem isto, um job PROCESSANDO órfão
 * ocuparia o teto de concorrência do tenant pra sempre. Ver
 * reapStaleScrapeJobs.
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo). Acionar a cada poucos minutos — o próprio
 * `timeoutSeconds` de cada job (mais a margem de segurança) decide quando um
 * job é considerado órfão, então rodar com frequência não reclassifica nada
 * antes da hora.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { reapStaleScrapeJobs } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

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

    const reaped = await reapStaleScrapeJobs();
    return NextResponse.json({ ok: true, reaped });
  } catch (error) {
    return handleApiError(error);
  }
}
