/**
 * GET /api/painel/whatsapp/accounts — contas de WhatsApp que o usuário pode ver
 * (= espaços permitidos) já com o status ao vivo do gateway. Se o gateway estiver
 * fora, devolve status "unknown" sem quebrar a UI.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { SPACES } from "@backend/lib/spaces/config";
import { gwJson } from "@backend/lib/whatsapp/gateway";
import { getAllowedWhatsAppSpaceIds } from "@backend/lib/whatsapp/guard";
import type { SessionState, WaAccount } from "@backend/lib/whatsapp/types";
import { prisma } from "@backend/lib/prisma";
import { getDefaultTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireAuth();
    const allowed = getAllowedWhatsAppSpaceIds(user);
    const tenantId = user.tenantId ?? getDefaultTenantId();

    const channelAccounts = await prisma.channelAccount.findMany({
      where: {
        tenantId,
        space: { in: allowed },
        channel: "WHATSAPP",
        active: true,
      },
      orderBy: { createdAt: "asc" },
    });
    const accountBySpace = new Map(
      channelAccounts.map((account) => [account.space, account]),
    );

    let states: SessionState[] = [];
    try {
      const data = await gwJson<{ sessions: SessionState[] }>("/sessions");
      states = data.sessions;
    } catch {
      /* gateway offline → status "unknown" */
    }

    const accounts: WaAccount[] = allowed.map((id) => {
      const channelAccount = accountBySpace.get(id);
      if (channelAccount?.provider === "WHATSAPP_CLOUD_API") {
        const configured = Boolean(
          process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim() &&
            process.env.WHATSAPP_CLOUD_API_VERSION?.trim(),
        );
        return {
          id,
          label: channelAccount.displayName || SPACES[id].name,
          status: configured ? "connected" : "unknown",
          phone: channelAccount.phoneNumber ?? undefined,
          displayName: channelAccount.displayName ?? undefined,
        };
      }

      const state = states.find(
        (s) => s.id === (channelAccount?.externalId ?? id),
      );
      return {
        id,
        label: channelAccount?.displayName || SPACES[id].name,
        status: state?.status ?? "unknown",
        phone: state?.phone,
        // Motivo real da parada (ex.: 405 antes do QR) — o painel mostra isso
        // em vez de deixar a conta "conectando" para sempre.
        error: state?.error,
        displayName: state?.displayName,
        notify: state?.notify,
      };
    });

    return NextResponse.json({ accounts });
  } catch (error) {
    return handleApiError(error);
  }
}
