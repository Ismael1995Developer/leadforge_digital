/** Envio manual de e-mail a partir do detalhe do negócio. */

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";
import { coBrandHeaderHtml } from "@backend/lib/marca/co-brand";
import {
  ensureEmailTransportReady,
  sendEmail,
  type EmailResult,
} from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import {
  EMAIL_SENDER_PROFILE_LABELS,
  type EmailSenderProfile,
} from "@backend/lib/email/sender-profile";
import { escapeHtml } from "@backend/lib/shared/html";
import {
  BadRequestError,
  NotFoundError,
  ServiceUnavailableError,
} from "@backend/lib/api";

export interface DealCommercialEmailInput {
  recipient: string;
  subject: string;
  body: string;
  templateId?: string;
  idempotencyKey: string;
}

export interface DealCommercialEmailDeps {
  ensureReady?: typeof ensureEmailTransportReady;
  send?: (options: Parameters<typeof sendEmail>[0]) => Promise<EmailResult>;
  resolveDispatch?: typeof resolveEmailDispatch;
}

/** Prévia de CC/remetente para a tela de confirmação — sem SMTP. */
export async function previewDealCommercialEmailDispatch(
  dealId: string,
  recipient: string,
): Promise<{
  cc: string[];
  senderProfile: EmailSenderProfile | null;
  senderProfileLabel: string | null;
}> {
  const [tenantId, space] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
  ]);
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, tenantId, space, deletedAt: null },
    select: { id: true, clientId: true },
  });
  if (!deal) throw new NotFoundError("Negócio não encontrado");

  const dispatch = await resolveEmailDispatch({
    eventKey: "crm.deal_manual",
    tenantId,
    space,
    to: recipient,
    clientId: deal.clientId,
  });
  return {
    cc: dispatch.cc,
    senderProfile: dispatch.senderProfile,
    senderProfileLabel: dispatch.senderProfile
      ? EMAIL_SENDER_PROFILE_LABELS[dispatch.senderProfile]
      : null,
  };
}

function baseUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_URL || "https://leadforgedigital.com.br";
}

function renderHtml(params: {
  body: string;
  spaceName: string;
  spaceLogoUrl: string | null;
  clientName: string | null;
  clientLogoUrl: string | null;
}): string {
  const body = escapeHtml(params.body).replace(/\r?\n/g, "<br />");
  const header = coBrandHeaderHtml(params);
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:640px;margin:0 auto;padding:24px;">
    <div style="border-radius:12px 12px 0 0;background:#071b38;color:#fff;padding:20px 24px;">${header}</div>
    <div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 12px 12px;background:#fff;padding:24px;font-size:14px;line-height:1.65;">${body}</div>
  </div>
</body></html>`;
}

/**
 * Serializa a mesma chave por advisory lock. O evento de sucesso é consultado
 * e gravado dentro da transação que envolve o SMTP, seguindo o precedente de
 * `sendProposalByEmail`: duplo clique/retry concorrente envia no máximo uma vez.
 */
export async function sendDealCommercialEmail(
  dealId: string,
  input: DealCommercialEmailInput,
  userId: string,
  deps: DealCommercialEmailDeps = {},
): Promise<{ duplicate: boolean }> {
  const [tenantId, space] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
  ]);
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, tenantId, space, deletedAt: null },
    select: { id: true, title: true, clientId: true, contactId: true },
  });
  if (!deal) throw new NotFoundError("Negócio não encontrado");

  const [client, template, spaceLogo] = await Promise.all([
    deal.clientId
      ? prisma.client.findFirst({
          where: {
            id: deal.clientId,
            tenantId,
            space,
            deletedAt: null,
          },
          select: { id: true, companyName: true },
        })
      : Promise.resolve(null),
    input.templateId
      ? prisma.messageTemplate.findFirst({
          where: {
            id: input.templateId,
            tenantId,
            space,
            deletedAt: null,
            active: true,
            channel: { in: ["E-mail", "EMAIL", "email"] },
          },
          select: { id: true },
        })
      : Promise.resolve(null),
    getSpaceLogo(space),
  ]);
  if (input.templateId && !template) {
    throw new BadRequestError("Template de e-mail inválido ou inativo.");
  }

  const clientLogo = client ? await getClientLogoForEmbedding(client.id) : null;
  const html = renderHtml({
    body: input.body,
    spaceName: isSpaceId(space) ? getSpace(space).name : "LeadForge Digital",
    spaceLogoUrl: spaceLogo ? `${baseUrl()}/api/marca/${space}/logo` : null,
    clientName: client?.companyName ?? null,
    clientLogoUrl:
      client && clientLogo
        ? `${baseUrl()}/api/public/clientes/${client.id}/logo`
        : null,
  });

  const ready = await (deps.ensureReady ?? ensureEmailTransportReady)();
  if (!ready.ready) {
    throw new ServiceUnavailableError(
      "O serviço de e-mail está indisponível. Tente novamente em instantes.",
    );
  }

  const lockKey = `deal-email:${dealId}:${input.idempotencyKey}`;
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
      const prior = await tx.commercialFlowEvent.findFirst({
        where: {
          tenantId,
          space,
          dealId,
          type: "deal.email_sent",
          metadata: { path: ["idempotencyKey"], equals: input.idempotencyKey },
        },
        select: { id: true },
      });
      if (prior) return { duplicate: true };

      const dispatch = await (deps.resolveDispatch ?? resolveEmailDispatch)({
        eventKey: "crm.deal_manual",
        tenantId,
        space,
        to: input.recipient,
        clientId: deal.clientId,
      });
      const result = await (deps.send ?? sendEmail)({
        to: input.recipient,
        subject: input.subject,
        html,
        ...(dispatch.senderProfile
          ? { senderProfile: dispatch.senderProfile }
          : {}),
        ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
      });
      if (result.success !== true) {
        throw new ServiceUnavailableError(
          "O e-mail não foi aceito pelo servidor. Revise o destinatário ou tente novamente.",
        );
      }

      await tx.commercialFlowEvent.create({
        data: {
          tenantId,
          space,
          type: "deal.email_sent",
          dealId,
          message: "E-mail comercial enviado manualmente.",
          metadata: {
            idempotencyKey: input.idempotencyKey,
            ...(template?.id ? { templateId: template.id } : {}),
          },
          createdById: userId,
        },
      });
      if (template?.id) {
        await tx.messageTemplate.updateMany({
          where: { id: template.id, tenantId, space },
          data: { usageCount: { increment: 1 } },
        });
      }
      return { duplicate: false };
    },
    { timeout: 40_000, maxWait: 10_000 },
  );
}
