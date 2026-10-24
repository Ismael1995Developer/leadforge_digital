/**
 * Conversão de fundo de funil do CRM local. Um negócio de pacote do site só
 * vira Purchase quando entra em uma etapa de categoria WON — nunca na criação
 * do lead ou no início do trial.
 *
 * Idempotência: `metaPurchaseStatus` (Deal) é reivindicado por uma UPDATE
 * atômica condicional antes de qualquer chamada à Meta — duas transições
 * concorrentes pro mesmo Deal (ex.: dois cliques rápidos em "salvar") nunca
 * passam as duas da reivindicação, então nunca chamam a Meta duas vezes. Ver
 * `MetaPurchaseStatus` no schema.prisma para o significado de cada estado.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  sendMetaCapiStoredEvent,
  type MetaCapiSendResult,
  type MetaCapiErrorDetail,
} from "./metaCapi";

/** Reivindicações em SENDING mais velhas que isso são consideradas travadas
 *  (processo caiu no meio da chamada à Meta) e podem ser reivindicadas de
 *  novo — sem isso, uma falha de processo deixaria o Deal preso pra sempre. */
const STALE_CLAIM_MS = 5 * 60_000;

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

/** Mensagem curta e seguro-pra-log a partir do erro da Graph API — nunca
 *  token, nunca PII (só código/subcódigo/fbtrace_id/mensagem da própria Meta). */
function formatCapiError(error?: MetaCapiErrorDetail): string {
  if (!error) return "Erro desconhecido da Meta CAPI.";
  const parts = [
    error.code != null ? `code=${error.code}` : null,
    error.subcode != null ? `subcode=${error.subcode}` : null,
    error.fbtraceId ? `fbtrace_id=${error.fbtraceId}` : null,
    error.message ? `message=${error.message}` : null,
  ].filter((p): p is string => Boolean(p));
  return parts.length > 0 ? parts.join(" ") : "Erro desconhecido da Meta CAPI.";
}

async function releaseClaim(
  dealId: string,
  data: Prisma.DealUncheckedUpdateInput,
): Promise<void> {
  await prisma.deal.update({ where: { id: dealId }, data }).catch((err) => {
    // Nunca deixa uma falha ao GRAVAR o status derrubar o fluxo — o evento já
    // foi decidido (enviado/pulado/falhou); só a auditoria não foi persistida.
    console.error("[Meta CAPI] Falha ao registrar status do Purchase.", {
      dealId,
      reason: err instanceof Error ? err.name : "unknown",
    });
  });
}

/**
 * Envia a compra de um pacote originado no site. `event_id` é determinístico
 * (`crm_purchase_<dealId>`) — estável entre tentativas, permitindo à Meta
 * deduplicar mesmo que este processo reenvie depois de uma falha anterior.
 */
export async function sendMetaPurchaseForWonDeal(
  dealId: string,
): Promise<MetaCapiSendResult> {
  const staleThreshold = new Date(Date.now() - STALE_CLAIM_MS);

  // Reivindicação atômica: PENDING/FAILED sempre reivindicáveis; SENDING só
  // depois de "travado" por tempo demais. SENT nunca — é terminal.
  const claim = await prisma.deal.updateMany({
    where: {
      id: dealId,
      OR: [
        { metaPurchaseStatus: { in: ["PENDING", "FAILED"] } },
        {
          metaPurchaseStatus: "SENDING",
          metaPurchaseLastAttemptAt: { lt: staleThreshold },
        },
      ],
    },
    data: {
      metaPurchaseStatus: "SENDING",
      metaPurchaseAttempts: { increment: 1 },
      metaPurchaseLastAttemptAt: new Date(),
    },
  });
  if (claim.count === 0) return "skipped";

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

    if (!deal || deal.stage !== "WON") {
      await releaseClaim(dealId, {
        metaPurchaseStatus: "SKIPPED",
        metaPurchaseLastError: "Deal não está (mais) em WON.",
      });
      return "skipped";
    }
    // Não envia vitórias de serviços/propostas que não nasceram nos pacotes
    // públicos desta campanha.
    if (!deal.sitePackageId || !deal.sitePackage) {
      await releaseClaim(dealId, {
        metaPurchaseStatus: "SKIPPED",
        metaPurchaseLastError:
          "Deal não se originou de um pacote público (sitePackageId ausente).",
      });
      return "skipped";
    }
    if (!deal.client) {
      // Explícito, não silencioso: sem cliente vinculado não há e-mail/telefone
      // pra construir o Purchase — fica registrado pra alguém acionar (ligar o
      // cliente ao negócio e disparar o reenvio manualmente).
      await releaseClaim(dealId, {
        metaPurchaseStatus: "SKIPPED",
        metaPurchaseLastError:
          "Deal sem cliente vinculado — Purchase não enviado.",
      });
      console.warn(
        "[Meta CAPI] Deal ganho sem cliente vinculado — Purchase não enviado.",
        { dealId },
      );
      return "skipped";
    }

    const metadata = metadataObject(deal.metadata);
    // O Purchase acontece dias depois, sem o cookie do visitante original.
    // Portanto, só pode usar a atribuição persistida quando aquele lead
    // autorizou Marketing. Registros antigos sem esta marca são bloqueados.
    if (metadata.marketingConsent !== true) {
      await releaseClaim(dealId, {
        metaPurchaseStatus: "SKIPPED",
        metaPurchaseLastError:
          "Consentimento de Marketing ausente ou revogado; Purchase não enviado.",
      });
      return "skipped";
    }

    const value = deal.estimatedValue == null ? 0 : Number(deal.estimatedValue);
    if (!Number.isFinite(value) || value <= 0) {
      await releaseClaim(dealId, {
        metaPurchaseStatus: "SKIPPED",
        metaPurchaseLastError: `Valor inválido para Purchase (estimatedValue=${deal.estimatedValue ?? "null"}).`,
      });
      return "skipped";
    }

    const eventId = `crm_purchase_${deal.id}`;
    const dispatch = await sendMetaCapiStoredEvent(
      {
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
      },
      true,
    );

    if (dispatch.status === "sent") {
      await releaseClaim(dealId, {
        metaPurchaseStatus: "SENT",
        metaPurchaseSentAt: new Date(),
        metaPurchaseLastError: null,
      });
      return "sent";
    }

    if (dispatch.status === "skipped") {
      // Ambiente (domínio fora de produção, token não configurado) — não é
      // uma falha do Deal. Volta pra PENDING: reivindicável de novo assim
      // que o ambiente estiver certo, sem contar como tentativa falhada.
      await releaseClaim(dealId, { metaPurchaseStatus: "PENDING" });
      return "skipped";
    }

    await releaseClaim(dealId, {
      metaPurchaseStatus: "FAILED",
      metaPurchaseLastError: formatCapiError(dispatch.error),
    });
    return "failed";
  } catch (error) {
    await releaseClaim(dealId, {
      metaPurchaseStatus: "FAILED",
      metaPurchaseLastError:
        error instanceof Error ? error.name : "Erro desconhecido.",
    });
    console.error("[Meta CAPI] Falha ao processar Purchase do CRM.", {
      dealId,
      reason: error instanceof Error ? error.name : "unknown",
    });
    return "failed";
  }
}
