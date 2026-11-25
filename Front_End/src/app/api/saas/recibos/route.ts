import { NextRequest } from "next/server";
import { z } from "zod";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { listReceiptsForHolder } from "@backend/lib/saas-billing/receipt-access";
import { billingResponse, ok } from "../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  produto: z.enum(["leadforge_flow", "erp_juridico"]),
});

/**
 * Pagamentos confirmados e recibos da PRÓPRIA organização do titular
 * (Feature-060). A organização vem da sessão, nunca da URL.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const { produto } = querySchema.parse({
      produto: req.nextUrl.searchParams.get("produto"),
    });
    return ok({ items: await listReceiptsForHolder(me.id, produto) });
  } catch (error) {
    return billingResponse(error);
  }
}
