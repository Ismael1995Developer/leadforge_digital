/**
 * Chamado, sugestão e indicação vindos do LegisPro pela ponte de máquina
 * (Feature-044). Os usuários do LegisPro não são usuários da LeadForge:
 * - o CHAMADO entra em nome do titular do escritório na LeadForge (dono ativo
 *   do tenant da organização) — o agendador exige um solicitante com nome e
 *   e-mail para virar ticket, e a resposta vai para o titular; quem abriu no
 *   LegisPro vai no fim da descrição;
 * - a SUGESTÃO entra sem autor (o nome de quem enviou vai no texto).
 * O resto é o fluxo de sempre: chamado vira ticket; sugestão aparece em Ideias.
 */
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { ConflictError } from "@backend/lib/api-errors";
import { createSupportRequest } from "@backend/lib/saas-support/repository";
import { supportRequestSchema } from "@backend/lib/saas-support/validation";
import {
  createIdea,
  ideaCreateSchema,
} from "@backend/lib/saas-ideas/repository";
import { getFlowReferral } from "@backend/lib/saas-referral/repository";
import { getProgram } from "@backend/lib/saas-referral/growth";

import { LEGISPRO_PRODUCT_KEY } from "./organization";

const requesterSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(200),
  })
  .strict();

export const bridgeSupportSchema = supportRequestSchema
  .extend({ requester: requesterSchema })
  .strict();

export const bridgeIdeaSchema = ideaCreateSchema
  .extend({ requester: requesterSchema })
  .strict();

/** Linha de assinatura do LegisPro no fim do texto (sem controle). */
function signed(text: string, requester: { name: string; email: string }) {
  return `${text}\n\n— Enviado pelo LegisPro por ${requester.name} <${requester.email}>`;
}

/** Titular do escritório na LeadForge: dono ATIVO do tenant da organização.
 * Feature-063: também usado pelo pedido estruturado do monitoramento SIJ. */
export async function organizationOwnerUserId(
  db: PrismaClient,
  organizationId: string,
): Promise<string | null> {
  const org = await db.saasOrganization.findUnique({
    where: { id: organizationId },
    select: { tenantId: true },
  });
  if (!org?.tenantId) return null;
  const owner = await db.tenantMembership.findFirst({
    where: {
      tenantId: org.tenantId,
      role: "owner",
      active: true,
      user: { active: true },
    },
    select: { userId: true },
  });
  return owner?.userId ?? null;
}

export async function createLegisproSupportRequest(
  db: PrismaClient,
  organizationId: string,
  data: z.infer<typeof bridgeSupportSchema>,
) {
  const { requester, ...request } = data;
  const ownerId = await organizationOwnerUserId(db, organizationId);
  if (!ownerId) {
    throw new ConflictError(
      "O escritório ainda não tem titular ativo na LeadForge para receber a resposta.",
    );
  }
  return createSupportRequest(db, {
    organizationId,
    userId: ownerId,
    // Limite por escritório e por quem abriu (o e-mail do LegisPro).
    rateKey: `legispro:${organizationId}:${requester.email.toLowerCase()}`,
    data: {
      ...request,
      description: signed(request.description, requester),
    },
  });
}

export async function createLegisproIdea(
  db: PrismaClient,
  organizationId: string,
  data: z.infer<typeof bridgeIdeaSchema>,
) {
  return createIdea(db, {
    organizationId,
    userId: null,
    data: {
      title: data.title,
      description: signed(data.description, data.requester),
    },
  });
}

/** Programa de indicação do LegisPro para o escritório, com o caminho do link. */
export async function loadLegisproReferral(
  db: PrismaClient,
  organizationId: string,
) {
  const [referral, program] = await Promise.all([
    getFlowReferral(db, organizationId, LEGISPRO_PRODUCT_KEY),
    getProgram(db, LEGISPRO_PRODUCT_KEY),
  ]);
  return {
    ...referral,
    active: program.active,
    path: `/assinar?produto=${LEGISPRO_PRODUCT_KEY}&ref=${encodeURIComponent(referral.code)}`,
  };
}
