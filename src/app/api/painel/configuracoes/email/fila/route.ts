/**
 * GET /api/painel/configuracoes/email/fila
 * Observabilidade mínima da fila de horário comercial (WAITING/SENT/FAILED).
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { listEmailDeliveryQueue } from "@backend/lib/email/delivery-queue";
import {
  EMAIL_EVENTS,
  isEmailEventKey,
  EMAIL_DELIVERY_POLICY_LABELS,
  resolveDeliveryPolicy,
} from "@backend/lib/email/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  WAITING: "Aguardando horário comercial",
  PROCESSING: "Enviando",
  SENT: "Enviado",
  FAILED: "Falhou",
  CANCELLED: "Cancelado",
};

export async function GET() {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const items = await listEmailDeliveryQueue({
      tenantId,
      space,
      limit: 40,
    });

    return NextResponse.json({
      space,
      items: items.map((row) => ({
        ...row,
        statusLabel: STATUS_LABEL[row.status] ?? row.status,
        eventLabel: isEmailEventKey(row.eventKey)
          ? EMAIL_EVENTS[row.eventKey].label
          : row.eventKey,
        deliveryPolicy: isEmailEventKey(row.eventKey)
          ? resolveDeliveryPolicy(row.eventKey)
          : null,
        deliveryPolicyLabel: isEmailEventKey(row.eventKey)
          ? EMAIL_DELIVERY_POLICY_LABELS[resolveDeliveryPolicy(row.eventKey)]
          : null,
      })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
