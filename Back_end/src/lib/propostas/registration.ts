/**
 * Cadastro complementar depois do pagamento (Feature-062).
 *
 * O link leva um token aleatório. No banco fica só o sha256. A página não
 * usa sessão e não cai no espaço padrão: o espaço é o da proposta achada
 * pelo hash. Pagamento confirmado e cadastro concluído continuam separados.
 */

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { ConflictError } from "@backend/lib/api-errors";
import { isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";
import { maskCpfCnpj, maskPhone } from "@backend/lib/shared/masks";
import { isValidBrPhone } from "@backend/lib/clientes/validation";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { sendEmail } from "@backend/lib/email/sender";
import { hasAnyRecurringItem, type ProposalItem } from "./types";

const TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export function registrationPath(token: string): string {
  return `/cadastro-proposta/${token}`;
}

const registrationSchema = z.object({
  personType: z.enum(["PF", "PJ"]),
  companyName: z.string().trim().min(2).max(160),
  contactName: z.string().trim().max(160).optional(),
  cpfCnpj: z.string().trim().min(11).max(20),
  email: z.string().trim().email().max(160),
  whatsapp: z.string().trim().min(10).max(20),
  zipCode: z.string().trim().min(8).max(12),
  streetName: z.string().trim().min(1).max(200),
  streetNumber: z.string().trim().min(1).max(20),
  neighborhood: z.string().trim().min(1).max(120),
  city: z.string().trim().min(1).max(120),
  state: z.string().trim().length(2),
  acceptedTerms: z.literal(true),
});

export type RegistrationInput = z.infer<typeof registrationSchema>;

export type RegistrationView =
  | { state: "invalid" }
  | { state: "expired" }
  | { state: "pending_payment"; title: string }
  | { state: "completed"; title: string }
  | {
      state: "form";
      title: string;
      prefill: { name: string; email: string; whatsapp: string };
    };

type Notify = (input: {
  to: string;
  url: string;
  title: string;
}) => Promise<void>;

async function defaultNotify(input: {
  to: string;
  url: string;
  title: string;
}): Promise<void> {
  await sendEmail({
    to: input.to,
    subject: "Complete seu cadastro",
    text: `Pagamento confirmado. Complete o cadastro da proposta "${input.title}": ${input.url}`,
  });
}

function tokenOk(token: string): boolean {
  return token.length >= 32 && token.length <= 200;
}

async function proposalIsPaid(
  proposalId: string,
  tenantId: string,
  space: string,
): Promise<boolean> {
  const paid = await prisma.invoice.findFirst({
    where: {
      proposalId,
      tenantId,
      space,
      status: "PAID",
      deletedAt: null,
    },
    select: { id: true },
  });
  return Boolean(paid);
}

/** Emite ou troca o link. Não marca ganho e não cria cliente. */
export async function issueProposalRegistration(input: {
  proposalId: string;
  tenantId: string;
  space: string;
  notify?: Notify;
  rotate?: boolean;
}): Promise<
  | { kind: "issued"; url: string; sent: boolean }
  | { kind: "skipped" }
  | { kind: "completed" }
> {
  const proposal = await prisma.proposal.findFirst({
    where: {
      id: input.proposalId,
      tenantId: input.tenantId,
      space: input.space,
      deletedAt: null,
    },
    select: {
      id: true,
      title: true,
      clientId: true,
      tenantId: true,
      space: true,
      deal: {
        select: {
          contact: { select: { email: true, name: true } },
        },
      },
    },
  });
  if (!proposal || proposal.clientId) return { kind: "skipped" };
  if (!(await proposalIsPaid(proposal.id, proposal.tenantId, proposal.space))) {
    return { kind: "skipped" };
  }
  const existing = await prisma.proposalRegistration.findUnique({
    where: { proposalId: proposal.id },
    select: { completedAt: true, expiresAt: true },
  });
  if (existing?.completedAt) return { kind: "completed" };
  if (!input.rotate && existing && existing.expiresAt.getTime() > Date.now()) {
    return { kind: "skipped" };
  }

  const token = randomBytes(32).toString("base64url");
  const payerEmail = proposal.deal?.contact?.email?.trim() || null;
  await prisma.proposalRegistration.upsert({
    where: { proposalId: proposal.id },
    create: {
      tenantId: proposal.tenantId,
      space: proposal.space,
      proposalId: proposal.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + TTL_MS),
      payerEmail,
    },
    update: {
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + TTL_MS),
      ...(payerEmail ? { payerEmail } : {}),
    },
  });

  const url = registrationPath(token);
  let sent = false;
  if (payerEmail) {
    try {
      await (input.notify ?? defaultNotify)({
        to: payerEmail,
        url,
        title: proposal.title,
      });
      sent = true;
    } catch (err) {
      await logCommercialEvent({
        tenantId: proposal.tenantId,
        space: proposal.space,
        type: "proposal.registration_email_failed",
        message: "O link de cadastro complementar não pôde ser enviado.",
        proposalId: proposal.id,
      });
      console.error(
        "[propostas] link de cadastro não enviado:",
        err instanceof Error ? err.name : "erro",
      );
    }
  }
  return { kind: "issued", url, sent };
}

/** Reenvio pelo painel. O espaço vem da proposta já escopada pela sessão. */
export async function resendProposalRegistration(
  proposalId: string,
  space: SpaceId,
): Promise<{ url: string; sent: boolean }> {
  const proposal = await prisma.proposal.findFirst({
    where: { id: proposalId, tenantId: "leadforge", space, deletedAt: null },
    select: { id: true, tenantId: true, space: true, clientId: true },
  });
  if (!proposal) throw new NotFoundError("Proposta não encontrada");
  if (proposal.clientId) {
    throw new BadRequestError("O cadastro desta proposta já foi concluído.");
  }
  const issued = await issueProposalRegistration({
    proposalId: proposal.id,
    tenantId: proposal.tenantId,
    space: proposal.space,
    rotate: true,
  });
  if (issued.kind === "completed") {
    throw new BadRequestError("O cadastro desta proposta já foi concluído.");
  }
  if (issued.kind !== "issued") {
    throw new BadRequestError(
      "O link só fica disponível depois que o pagamento é confirmado.",
    );
  }
  return { url: issued.url, sent: issued.sent };
}

export async function getRegistrationView(
  token: string,
): Promise<RegistrationView> {
  if (!tokenOk(token)) return { state: "invalid" };
  const row = await prisma.proposalRegistration.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      proposal: {
        select: {
          id: true,
          title: true,
          tenantId: true,
          space: true,
          clientId: true,
          deletedAt: true,
          deal: {
            select: {
              contact: {
                select: { name: true, email: true, whatsapp: true },
              },
            },
          },
        },
      },
    },
  });
  if (!row || row.proposal.deletedAt) return { state: "invalid" };
  if (
    row.tenantId !== row.proposal.tenantId ||
    row.space !== row.proposal.space
  ) {
    return { state: "invalid" };
  }
  if (row.completedAt || row.proposal.clientId) {
    return { state: "completed", title: row.proposal.title };
  }
  if (row.expiresAt.getTime() <= Date.now()) return { state: "expired" };
  const paid = await proposalIsPaid(
    row.proposal.id,
    row.proposal.tenantId,
    row.proposal.space,
  );
  if (!paid) return { state: "pending_payment", title: row.proposal.title };
  const contact = row.proposal.deal?.contact;
  return {
    state: "form",
    title: row.proposal.title,
    prefill: {
      name: contact?.name ?? "",
      email: contact?.email ?? row.payerEmail ?? "",
      whatsapp: contact?.whatsapp ?? "",
    },
  };
}

async function finishAfterCommit(proposal: {
  id: string;
  tenantId: string;
  space: string;
  items: unknown;
  billingCadence: string | null;
  title: string;
  dealId: string | null;
}): Promise<void> {
  if (!isSpaceId(proposal.space)) return;
  const space = proposal.space;
  const { activateServicesForPaidProposal, createContractWithOutcome } =
    await import("@backend/lib/contratos/repository");
  const { markDealWon } = await import("@backend/lib/crm/repository");
  try {
    await activateServicesForPaidProposal(proposal.id, space, new Date());
  } catch (err) {
    console.error("[propostas] ativação depois do cadastro falhou:", err);
  }
  const items = Array.isArray(proposal.items)
    ? (proposal.items as ProposalItem[])
    : [];
  if (hasAnyRecurringItem(items)) {
    const cadence = proposal.billingCadence;
    const duration =
      cadence === "MONTHLY" ||
      cadence === "QUARTERLY" ||
      cadence === "SEMIANNUAL" ||
      cadence === "YEARLY"
        ? cadence
        : "YEARLY";
    try {
      await createContractWithOutcome(
        {
          proposalId: proposal.id,
          duration,
          startDate: new Date().toISOString().slice(0, 10),
          autoRenew: true,
        },
        undefined,
        space,
      );
    } catch (err) {
      await logCommercialEvent({
        tenantId: proposal.tenantId,
        space,
        type: "contract.generation_blocked",
        message:
          "Cliente convertido, mas o contrato não pôde ser gerado agora.",
        proposalId: proposal.id,
      });
      console.error("[propostas] contrato na conversão falhou:", err);
    }
  }
  if (proposal.dealId) {
    try {
      await markDealWon(proposal.dealId, undefined, proposal.id);
    } catch (err) {
      console.error("[propostas] ganho depois do cadastro falhou:", err);
    }
  }
}

/** Grava o cadastro e converte. A segunda chamada não cria outro cliente. */
export async function completeProposalRegistration(
  token: string,
  raw: unknown,
): Promise<{ ok: true }> {
  if (!tokenOk(token)) throw new NotFoundError("Link inválido");
  const input = registrationSchema.parse(raw);
  if (!isValidCpfCnpj(input.cpfCnpj, input.personType)) {
    throw new BadRequestError(
      input.personType === "PJ" ? "CNPJ inválido" : "CPF inválido",
    );
  }
  if (!isValidBrPhone(input.whatsapp)) {
    throw new BadRequestError("WhatsApp inválido");
  }
  if (input.personType === "PJ" && !input.contactName?.trim()) {
    throw new BadRequestError("Informe o responsável");
  }

  const row = await prisma.proposalRegistration.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      proposal: true,
    },
  });
  if (!row || row.proposal.deletedAt) throw new NotFoundError("Link inválido");
  if (row.expiresAt.getTime() <= Date.now() && !row.completedAt) {
    throw new BadRequestError("Este link expirou. Peça um novo envio.");
  }
  if (
    !(await proposalIsPaid(row.proposal.id, row.tenantId, row.space)) &&
    !row.proposal.clientId
  ) {
    throw new BadRequestError("O pagamento ainda não foi confirmado.");
  }

  if (row.completedAt && row.proposal.clientId) {
    await finishAfterCommit(row.proposal);
    return { ok: true };
  }

  const masked = maskCpfCnpj(input.cpfCnpj, input.personType);
  const digits = input.cpfCnpj.replace(/\D/g, "");

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${row.proposalId} FOR UPDATE`;
    const fresh = await tx.proposal.findFirst({
      where: {
        id: row.proposalId,
        tenantId: row.tenantId,
        space: row.space,
        deletedAt: null,
      },
      select: { clientId: true, dealId: true },
    });
    if (!fresh) throw new NotFoundError("Proposta não encontrada");
    if (fresh.clientId) {
      await tx.proposalRegistration.update({
        where: { id: row.id },
        data: { completedAt: new Date(), payerEmail: input.email },
      });
      return;
    }

    const other = await tx.client.findFirst({
      where: {
        tenantId: row.tenantId,
        space: row.space,
        deletedAt: null,
        OR: [{ cpfCnpj: masked }, { cpfCnpj: digits }],
      },
      select: { id: true },
    });
    if (other) {
      throw new ConflictError(
        "Este documento já pertence a outro cliente. O comercial precisa resolver antes de continuar.",
      );
    }

    const client = await tx.client.create({
      data: {
        tenantId: row.tenantId,
        space: row.space,
        companyName: input.companyName,
        contactName:
          input.personType === "PJ" ? input.contactName!.trim() : null,
        email: input.email,
        whatsapp: maskPhone(input.whatsapp),
        personType: input.personType,
        cpfCnpj: masked,
        zipCode: input.zipCode,
        streetName: input.streetName,
        streetNumber: input.streetNumber,
        neighborhood: input.neighborhood,
        city: input.city,
        state: input.state.toUpperCase(),
        status: "LEAD",
      },
    });

    await tx.proposal.updateMany({
      where: {
        id: row.proposalId,
        tenantId: row.tenantId,
        space: row.space,
        clientId: null,
      },
      data: { clientId: client.id },
    });
    await tx.invoice.updateMany({
      where: {
        proposalId: row.proposalId,
        tenantId: row.tenantId,
        space: row.space,
        clientId: null,
        deletedAt: null,
      },
      data: { clientId: client.id },
    });
    if (fresh.dealId) {
      await tx.deal.updateMany({
        where: {
          id: fresh.dealId,
          tenantId: row.tenantId,
          space: row.space,
          clientId: null,
          deletedAt: null,
        },
        data: { clientId: client.id },
      });
    }
    await tx.proposalRegistration.update({
      where: { id: row.id },
      data: { completedAt: new Date(), payerEmail: input.email },
    });
  });

  const linked = await prisma.proposal.findFirst({
    where: { id: row.proposalId, tenantId: row.tenantId, space: row.space },
  });
  if (linked?.clientId) await finishAfterCommit(linked);
  await logCommercialEvent({
    tenantId: row.tenantId,
    space: row.space,
    type: "proposal.registration_completed",
    message: "Cadastro complementar concluído e cliente vinculado.",
    proposalId: row.proposalId,
    dealId: row.proposal.dealId,
  });
  return { ok: true };
}
