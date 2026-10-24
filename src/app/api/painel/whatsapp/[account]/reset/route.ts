/**
 * POST /api/painel/whatsapp/[account]/reset — apaga as credenciais desta conta
 * (e só dela) e sobe um socket novo, respondendo quando houver QR, conexão ou
 * erro. É o caminho de saída de um erro definitivo, como o 405 antes do QR.
 *
 * Diferente do /logout: o logout encerra e fica desconectado; o reset já tenta
 * gerar um QR novo. O gateway trata chamadas concorrentes como um único reset.
 */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@backend/lib/whatsapp/guard";
import { gwJson } from "@backend/lib/whatsapp/gateway";
import type { SessionState } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const { account } = await params;
  return guardAndRun(
    account,
    ({ account }) =>
      gwJson<{ state: SessionState }>(`/sessions/${account}/reset`, {
        method: "POST",
      }),
    { admin: true },
  );
}
