/**
 * GET /api/painel/whatsapp/accounts — contas de WhatsApp que o usuário pode ver
 * (= espaços permitidos) já com o status ao vivo do gateway. Se o gateway estiver
 * fora, devolve status "unknown" sem quebrar a UI.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { SPACES } from "@/lib/spaces/config";
import { gwJson } from "@/lib/whatsapp/gateway";
import { getAllowedWhatsAppSpaceIds } from "@/lib/whatsapp/guard";
import type { SessionState, WaAccount } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireAuth();
    const allowed = getAllowedWhatsAppSpaceIds(user);

    let states: SessionState[] = [];
    try {
      const data = await gwJson<{ sessions: SessionState[] }>("/sessions");
      states = data.sessions;
    } catch {
      /* gateway offline → status "unknown" */
    }

    const accounts: WaAccount[] = allowed.map((id) => {
      const state = states.find((s) => s.id === id);
      return {
        id,
        label: SPACES[id].name,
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
