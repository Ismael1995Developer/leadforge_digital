/**
 * POST /api/webhooks/n8n — porta de ENTRADA das automações. O motor N8N faz
 * POST aqui pra empurrar resultados de volta ao OS (ex.: métrica de campanha
 * → AdDailyEntry, e o KPI da aba Tráfego recomputa sozinho).
 *
 * Autenticação: header `x-n8n-secret` == N8N_INGEST_SECRET (segredo PRÓPRIO,
 * separado do CRON_SECRET — fronteira de confiança diferente). Sem o segredo
 * configurado no ambiente → 503 (não quebra nada, só desliga a ingestão).
 * Roda sem cookie de sessão. Contrato dos payloads em docs/n8n/README.md.
 *
 * Corpo: { type, clientId, idempotencyKey?, payload }. Ver lib/integracoes/ingest.
 */
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { handleN8nIngest } from "@backend/lib/integracoes/ingest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.N8N_INGEST_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Ingestão desativada: N8N_INGEST_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-n8n-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json(
        { error: "Corpo JSON inválido." },
        { status: 400 },
      );
    }

    const result = await handleN8nIngest(body);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return handleApiError(err);
  }
}
