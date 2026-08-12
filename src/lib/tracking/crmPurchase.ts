/**
 * Conversão de fundo de funil do CRM local. Um negócio de pacote do site só
 * vira Purchase quando entra em uma etapa de categoria WON — nunca na criação
 * do lead ou no início do trial.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendMetaCapiStoredEvent, type MetaCapiSendResult } from "./metaCapi";

function metadataObject(
  value: Prisma.JsonValue | null,
): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function metadataText(
  metadata: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = metadata[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Envia a compra de um pacote originado no site. O event_id é estável por
 * Deal e o sucesso fica registrado no metadata, então mover/reabrir o card
 * não duplica receita no dataset.
 */
export async function sendMetaPurchaseForWonDeal(
  dealId: string,
): Promise<MetaCapiSendResult> {
  try {
    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      include: {
        client: {
          select: {
            companyName: true,
            contactName: true,
            email: true,
            whatsapp: true,
          },
        },
        sitePackage: { select: { id: true, name: true } },
      },
    });

    // Não envia vitórias de serviços/propostas que não nasceram nos pacotes
    // públicos desta campanha.
    if (
      !deal ||
      deal.stage !== "WON" ||
      !deal.sitePackageId ||
      !deal.sitePackage ||
      !deal.client
    ) {
      return "skipped";
    }

    const metadata = metadataObject(deal.metadata);
    if (metadataText(metadata, "metaPurchaseSentAt")) return "skipped";

    const value = deal.estimatedValue == null ? 0 : Number(deal.estimatedValue);
    if (!Number.isFinite(value) || value <= 0) {
      console.warn("[Meta CAPI] Purchase ignorado por valor inválido.", {
        dealId,
      });
      return "skipped";
    }

    const eventId =
      metadataText(metadata, "metaPurchaseEventId") ??
      `crm_purchase_${deal.id}`;
    const attemptedAt = new Date().toISOString();
    const result = await sendMetaCapiStoredEvent({
      eventName: "Purchase",
      eventId,
      eventTime: Math.floor((deal.wonAt ?? new Date()).getTime() / 1000),
      eventSourceUrl:
        metadataText(metadata, "pageUrl") ??
        "https://leadforgedigital.com.br/crm-whatsapp-ia",
      fallbackPath: "/crm-whatsapp-ia",
      email: deal.client.email,
      phone: deal.client.whatsapp,
      fullName: deal.client.contactName ?? deal.client.companyName,
      fbc: metadataText(metadata, "fbc"),
      fbp: metadataText(metadata, "fbp"),
      clientIpAddress: metadataText(metadata, "ip"),
      clientUserAgent: metadataText(metadata, "userAgent"),
      customData: {
        currency: "BRL",
        value,
        content_name: deal.sitePackage.name,
        content_ids: [deal.sitePackage.id],
        content_type: "product",
        order_id: deal.id,
      },
    });

    await prisma.deal.update({
      where: { id: deal.id },
      data: {
        metadata: {
          ...metadata,
          metaPurchaseEventId: eventId,
          metaPurchaseLastAttemptAt: attemptedAt,
          metaPurchaseStatus: result,
          ...(result === "sent" ? { metaPurchaseSentAt: attemptedAt } : {}),
        } as Prisma.InputJsonValue,
      },
    });

    return result;
  } catch (error) {
    console.error("[Meta CAPI] Falha ao processar Purchase do CRM.", {
      dealId,
      reason: error instanceof Error ? error.name : "unknown",
    });
    return "failed";
  }
}
