/**
 * Fluxo do Gerador de Bio para Instagram: a IA (bio-ai) só é chamada depois
 * de um pagamento aprovado — nunca antes. Sem créditos, `createGeneration`
 * devolve um exemplo genérico curado por nicho (BioNicheExample, sem custo
 * de IA nenhum). Ao pagar (reference = visitorToken, reaproveitando o
 * gateway de pagamentos existente), `unlockAndGenerate` concede 3 créditos e
 * já gera a bio real do visitante na hora, consumindo 1 crédito — os outros
 * 2 ficam disponíveis pra gerar de novo depois sem pagar de novo.
 */

import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { findOrCreateClientIdentity } from "@backend/lib/clientes/identity";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import {
  NotFoundError,
  BadRequestError,
  ServiceUnavailableError,
} from "@backend/lib/api";
import {
  generateBios,
  configured as aiConfigured,
} from "@backend/lib/bio-ai/client";
import type { BioAiResult, BioGoal, BioStyle } from "@backend/lib/bio-ai/types";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { LEAD_NOVO_AUTOMATION_TYPE } from "@backend/lib/automacoes/types";
import type {
  GenerateBioInput,
  GenerateBioResult,
  DesbloquearInput,
  DesbloquearOutput,
  BioGenerationView,
} from "./types";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const CREDIT_BATCH = 3;
const PRICE_FIRST = 4.9;
const PRICE_REPEAT = 2.45;

export function priceForPurchase(purchaseCount: number): number {
  return purchaseCount === 0 ? PRICE_FIRST : PRICE_REPEAT;
}

async function getOrCreateVisitor(token: string) {
  return prisma.bioVisitor.upsert({
    where: { token },
    update: {},
    create: { tenantId: TENANT_ID, space: SPACE, token },
  });
}

interface RealBioInput {
  visitorToken: string;
  handle?: string;
  activity: string;
  audience?: string;
  goal: BioGoal;
  style: BioStyle;
}

/** Chama a IA de verdade, grava a geração e consome 1 crédito do visitante. */
async function generateRealBioAndConsumeCredit(
  input: RealBioInput,
  visitorId: string,
): Promise<string> {
  if (!aiConfigured()) {
    throw new ServiceUnavailableError("Ferramenta indisponível no momento.");
  }

  const result = await generateBios({
    handle: input.handle || "@seuperfil",
    activity: input.activity,
    audience: input.audience || undefined,
    goal: input.goal,
    style: input.style,
  });

  const token = crypto.randomUUID();

  await prisma.$transaction([
    prisma.bioGeneration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        visitorToken: input.visitorToken,
        handle: input.handle || null,
        activity: input.activity,
        audience: input.audience || null,
        goal: input.goal,
        style: input.style,
        bios: result as unknown as object,
        token,
      },
    }),
    prisma.bioVisitor.update({
      where: { id: visitorId },
      data: { paidCredits: { decrement: 1 } },
    }),
  ]);

  return token;
}

/**
 * Com créditos disponíveis: gera a bio real via IA (consome 1 crédito).
 * Sem créditos: devolve o exemplo curado do nicho (grátis, sem IA) + o
 * preço do próximo pacote de créditos.
 */
export async function createGeneration(
  input: GenerateBioInput,
): Promise<GenerateBioResult> {
  const visitor = await getOrCreateVisitor(input.visitorToken);

  if (visitor.paidCredits <= 0) {
    const example = await prisma.bioNicheExample.findFirst({
      where: { niche: input.niche, active: true, tenantId: TENANT_ID },
    });
    if (!example) {
      throw new NotFoundError("Exemplo não encontrado para este nicho.");
    }
    return {
      status: "example",
      niche: input.niche,
      label: example.label,
      bios: example.bios as unknown as BioAiResult,
      nextPrice: priceForPurchase(visitor.purchaseCount),
    };
  }

  const token = await generateRealBioAndConsumeCredit(input, visitor.id);
  return { status: "unlocked", token };
}

export async function getGenerationView(
  token: string,
): Promise<BioGenerationView> {
  const generation = await prisma.bioGeneration.findFirst({
    where: { token, tenantId: TENANT_ID, space: SPACE },
  });
  if (!generation) {
    throw new NotFoundError("Geração não encontrada.");
  }
  return { bios: generation.bios as unknown as BioAiResult };
}

async function registerLead(
  visitorId: string,
  input: DesbloquearInput,
): Promise<void> {
  const { client } = await findOrCreateClientIdentity({
    tenantId: TENANT_ID,
    space: SPACE,
    nome: input.contactName || "Lead Gerador de Bio",
    email: input.contactEmail || undefined,
    whatsapp: input.contactWhatsapp || undefined,
    notes: `Comprou créditos do Gerador de Bio Instagram. Consentimento LGPD: autorizou o contato em ${new Date().toLocaleString("pt-BR")}.`,
    origin: "bio-instagram",
  });

  const pipeline = await getDefaultPipeline(TENANT_ID, SPACE);
  const initialStage =
    pipeline.stages.find((s) => s.isInitial) ?? pipeline.stages[0];
  await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Gerador de Bio Instagram — ${input.contactName || "lead"}`,
      clientId: client.id,
      stage: "NEW_LEAD",
      pipelineId: pipeline.id,
      stageId: initialStage?.id,
      source: "Gerador de Bio Instagram",
      interest: "Ferramenta paga — pacote de créditos de bio",
    },
  });

  await prisma.bioVisitor.update({
    where: { id: visitorId },
    data: { clientId: client.id },
  });

  await triggerAutomationsByType(SPACE, LEAD_NOVO_AUTOMATION_TYPE, {
    clientId: client.id,
    clientName: client.companyName,
    whatsapp: client.whatsapp,
    email: client.email,
    origem: "Gerador de Bio Instagram",
  }).catch(() => {
    // Nunca falha o desbloqueio por causa da automação.
  });
}

/**
 * Chamado depois que o checkout aprova o pagamento (reference = visitorToken).
 * Concede +3 créditos e já gera a bio real com 1 deles. Idempotente via
 * `BioCreditGrant.paymentId` (unique) + `generatedToken`: um reenvio (retry
 * de rede, duplo clique) nunca concede créditos nem gera 2x — devolve o
 * mesmo resultado da primeira vez.
 */
export async function unlockAndGenerate(
  input: DesbloquearInput,
): Promise<DesbloquearOutput> {
  const payment = await prisma.payment.findFirst({
    where: {
      id: input.paymentId,
      reference: input.visitorToken,
      space: SPACE,
      status: "approved",
    },
    select: { id: true },
  });
  if (!payment) {
    throw new BadRequestError("Pagamento não encontrado ou não aprovado.");
  }

  const visitor = await prisma.bioVisitor.findFirst({
    where: { token: input.visitorToken, tenantId: TENANT_ID, space: SPACE },
  });
  if (!visitor) {
    throw new NotFoundError("Visitante não encontrado.");
  }

  let grant = await prisma.bioCreditGrant.findUnique({
    where: { paymentId: payment.id },
  });

  if (grant?.generatedToken) {
    return { token: grant.generatedToken };
  }

  if (!grant) {
    try {
      grant = await prisma.bioCreditGrant.create({
        data: {
          visitorToken: input.visitorToken,
          paymentId: payment.id,
          credits: CREDIT_BATCH,
        },
      });
      await prisma.bioVisitor.update({
        where: { id: visitor.id },
        data: {
          paidCredits: { increment: CREDIT_BATCH },
          purchaseCount: { increment: 1 },
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        // Outra requisição concorrente já concedeu os créditos deste pagamento.
        grant = await prisma.bioCreditGrant.findUniqueOrThrow({
          where: { paymentId: payment.id },
        });
      } else {
        throw err;
      }
    }
  }

  if (
    input.consent &&
    !visitor.clientId &&
    (input.contactName || input.contactEmail)
  ) {
    await registerLead(visitor.id, input);
  }

  const freshVisitor = await prisma.bioVisitor.findUniqueOrThrow({
    where: { id: visitor.id },
  });
  const token = await generateRealBioAndConsumeCredit(input, freshVisitor.id);

  await prisma.bioCreditGrant.update({
    where: { paymentId: payment.id },
    data: { generatedToken: token },
  });

  return { token };
}
