import { NextRequest } from "next/server";
import { z } from "zod";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { resolveHolder } from "@backend/lib/saas-billing/holder";
import { customerLoyaltyView } from "@backend/lib/saas-loyalty/views";
import { billingResponse, ok } from "../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  produto: z.enum(["leadforge_flow", "erp_juridico"]),
});

/**
 * GET /api/saas/fidelidade?produto= — o titular vê os benefícios, o progresso e
 * o histórico da PRÓPRIA organização (Feature-056.3). A organização vem da
 * sessão, nunca da URL; só leitura.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const query = querySchema.parse({
      produto: req.nextUrl.searchParams.get("produto"),
    });
    const holder = await resolveHolder(me.id, { requireTwoFactor: false });
    return ok(
      await customerLoyaltyView(prisma, holder.organizationId, query.produto),
    );
  } catch (error) {
    return billingResponse(error);
  }
}
