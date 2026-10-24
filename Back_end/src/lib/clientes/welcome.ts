/**
 * Boas-vindas na PRIMEIRA ativação comercial do Client (LEAD|NEGOTIATION → ACTIVE).
 *
 * Idempotência: CommercialFlowEvent `client.welcome_sent` com metadata.clientId
 * (sem migration — type string). Claim antes do SMTP evita duplicata sob
 * concorrência. A barreira principal continua sendo updateMany com
 * status IN (LEAD, NEGOTIATION) — só um caminho de ativação “vence”.
 *
 * Falha SMTP: NÃO reverte ACTIVE / contrato / Deal. Best-effort + log sanitizado.
 */

import { prisma } from "@backend/lib/prisma";
import { getSpace, isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { renderClientWelcomeForDispatch } from "@backend/lib/email/templates/render-dispatch";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { logWarn } from "@backend/lib/observability/logger";

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

function looksLikeEmail(value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

async function findWelcomeSentEvent(input: {
  tenantId: string;
  space: string;
  clientId: string;
}): Promise<boolean> {
  const existing = await prisma.commercialFlowEvent.findFirst({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      type: "client.welcome_sent",
      metadata: { path: ["clientId"], equals: input.clientId },
    },
    select: { id: true },
  });
  return Boolean(existing);
}

/**
 * Claim soft antes do SMTP. Sem índice único no schema — a ativação
 * condicional (updateMany LEAD|NEGOTIATION) é a barreira principal.
 */
async function claimWelcomeSent(input: {
  tenantId: string;
  space: string;
  clientId: string;
  dealId?: string | null;
  contractId?: string | null;
  proposalId?: string | null;
}): Promise<boolean> {
  if (
    await findWelcomeSentEvent({
      tenantId: input.tenantId,
      space: input.space,
      clientId: input.clientId,
    })
  ) {
    return false;
  }
  await prisma.commercialFlowEvent.create({
    data: {
      tenantId: input.tenantId,
      space: input.space,
      type: "client.welcome_sent",
      message: "Boas-vindas claimadas (1ª ativação comercial).",
      dealId: input.dealId ?? null,
      contractId: input.contractId ?? null,
      proposalId: input.proposalId ?? null,
      metadata: { clientId: input.clientId },
    },
  });
  return true;
}

export type EnsureClientWelcomeResult =
  | { status: "sent" }
  | { status: "queued" }
  | { status: "skipped"; reason: "already_sent" | "no_email" | "not_active" }
  | { status: "failed" };

/**
 * Dispara `client.welcome` se ainda não houve claim para este Client.
 * Nunca lança — ativação comercial já commitada é autoridade.
 */
export async function ensureClientWelcomeEmail(input: {
  tenantId: string;
  space: string;
  clientId: string;
  dealId?: string | null;
  contractId?: string | null;
  proposalId?: string | null;
}): Promise<EnsureClientWelcomeResult> {
  try {
    const space: SpaceId = isSpaceId(input.space) ? input.space : "marketing";
    const client = await prisma.client.findFirst({
      where: {
        id: input.clientId,
        tenantId: input.tenantId,
        space,
        deletedAt: null,
      },
      select: {
        id: true,
        status: true,
        email: true,
        companyName: true,
        contactName: true,
      },
    });
    if (!client || client.status !== "ACTIVE") {
      return { status: "skipped", reason: "not_active" };
    }

    const email = client.email?.trim() ?? "";
    if (!looksLikeEmail(email)) {
      await logCommercialEvent({
        tenantId: input.tenantId,
        space,
        type: "client.welcome_skipped",
        message: "Boas-vindas não enviadas: Client sem e-mail válido.",
        dealId: input.dealId,
        contractId: input.contractId,
        proposalId: input.proposalId,
        metadata: { clientId: client.id, reason: "no_email" },
      });
      return { status: "skipped", reason: "no_email" };
    }

    const claimed = await claimWelcomeSent({
      tenantId: input.tenantId,
      space,
      clientId: client.id,
      dealId: input.dealId,
      contractId: input.contractId,
      proposalId: input.proposalId,
    });
    if (!claimed) {
      return { status: "skipped", reason: "already_sent" };
    }

    const brandName = getSpace(space).name;
    const [spaceLogo, clientLogo] = await Promise.all([
      getSpaceLogo(space),
      getClientLogoForEmbedding(client.id),
    ]);
    const spaceLogoUrl = spaceLogo
      ? `${baseUrl()}/api/marca/${space}/logo`
      : null;
    const clientLogoUrl = clientLogo
      ? `${baseUrl()}/api/public/clientes/${client.id}/logo`
      : null;

    const welcome = {
      brandName,
      spaceLogoUrl,
      clientCompanyName: client.companyName ?? null,
      clientContactName: client.contactName ?? null,
      clientLogoUrl,
    };

    const rendered = await renderClientWelcomeForDispatch({
      tenantId: input.tenantId,
      space,
      welcome,
    });

    const outcome = await sendAutomaticEmail({
      eventKey: "client.welcome",
      tenantId: input.tenantId,
      space,
      idempotencyKey: `client.welcome:${client.id}`,
      eventOccurredAt: new Date(),
      clientId: client.id,
      to: email,
      subject: rendered.subject,
      html: rendered.html,
      recipientHint: {
        kind: "client_email",
        clientId: client.id,
      },
    });

    if (outcome.kind === "FAILED") {
      await logCommercialEvent({
        tenantId: input.tenantId,
        space,
        type: "client.welcome_failed",
        message: "Falha ao enviar e-mail de boas-vindas (SMTP).",
        dealId: input.dealId,
        contractId: input.contractId,
        proposalId: input.proposalId,
        metadata: { clientId: client.id },
      });
      void logWarn({
        scope: "clientes",
        action: "welcome-email",
        message: "Falha SMTP no client.welcome — ACTIVE preservado.",
        tenantId: input.tenantId,
        space,
        metadata: { clientId: client.id },
      });
      return { status: "failed" };
    }

    return { status: outcome.kind === "QUEUED" ? "queued" : "sent" };
  } catch (err) {
    try {
      await logCommercialEvent({
        tenantId: input.tenantId,
        space: input.space,
        type: "client.welcome_failed",
        message: "Falha inesperada no fluxo de boas-vindas.",
        dealId: input.dealId,
        contractId: input.contractId,
        proposalId: input.proposalId,
        metadata: { clientId: input.clientId },
      });
      void logWarn({
        scope: "clientes",
        action: "welcome-email",
        message: "Exceção no client.welcome — ACTIVE preservado.",
        tenantId: input.tenantId,
        space: input.space,
        error: err instanceof Error ? err : undefined,
        metadata: { clientId: input.clientId },
      });
    } catch {
      // Nunca propaga.
    }
    return { status: "failed" };
  }
}
