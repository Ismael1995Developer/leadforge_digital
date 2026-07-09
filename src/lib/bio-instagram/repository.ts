/**
 * Fluxo do Gerador de Bio para Instagram: cota grátis + créditos pagos.
 * Cada visitante (identificado por `visitorToken`, um id anônimo gerado no
 * navegador) tem 3 gerações grátis via IA — o resultado completo fica
 * mascarado até a compra de um pacote de +3 créditos (R$ 4,90 na 1ª compra,
 * R$ 2,45 nas seguintes). A compra também libera as bios das gerações
 * grátis anteriores. Gerações feitas usando crédito pago já nascem
 * desbloqueadas (o crédito já "pagou" por elas). Reaproveita o gateway de
 * pagamentos existente — o checkout chama /api/pagamentos/criar direto,
 * com `reference: visitorToken`.
 */

import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { NotFoundError, BadRequestError } from "@/lib/api";
import { generateBios } from "@/lib/bio-ai/client";
import { triggerAutomationsByType } from "@/lib/automacoes/repository";
import { LEAD_NOVO_AUTOMATION_TYPE } from "@/lib/automacoes/types";
import type {
  GenerateBioInput,
  GenerateBioResult,
  GrantCreditsInput,
  GrantCreditsOutput,
  BioGenerationView,
} from "./types";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const PREVIEW_LINE_MAX = 42;
const FREE_LIMIT = 3;
const CREDIT_BATCH = 3;
const PRICE_FIRST = 4.9;
const PRICE_REPEAT = 2.45;

export function priceForPurchase(purchaseCount: number): number {
  return purchaseCount === 0 ? PRICE_FIRST : PRICE_REPEAT;
}

function buildPreviewLines(firstBioText: string): string[] {
  const lines = firstBioText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2)
    .map((l) =>
      l.length > PREVIEW_LINE_MAX ? `${l.slice(0, PREVIEW_LINE_MAX)}…` : l,
    );
  return lines.length ? lines : ["Sua bio está pronta! 🎉"];
}

async function getOrCreateVisitor(token: string) {
  return prisma.bioVisitor.upsert({
    where: { token },
    update: {},
    create: { tenantId: TENANT_ID, space: SPACE, token },
  });
}

export async function createGeneration(
  input: GenerateBioInput,
): Promise<GenerateBioResult> {
  const visitor = await getOrCreateVisitor(input.visitorToken);

  const hasFreeLeft = visitor.freeGenerationsUsed < FREE_LIMIT;
  if (!hasFreeLeft && visitor.paidCredits <= 0) {
    return {
      status: "limit_reached",
      nextPrice: priceForPurchase(visitor.purchaseCount),
    };
  }

  const result = await generateBios({
    handle: input.handle || "@seuperfil",
    activity: input.activity,
    audience: input.audience || undefined,
    goal: input.goal,
    style: input.style,
  });

  const previewLines = buildPreviewLines(result.variants[0]?.text ?? "");
  const token = crypto.randomUUID();
  const status = hasFreeLeft ? "generated" : "unlocked";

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
        previewLines,
        bios: result as unknown as object,
        status,
        token,
      },
    }),
    prisma.bioVisitor.update({
      where: { id: visitor.id },
      data: hasFreeLeft
        ? { freeGenerationsUsed: { increment: 1 } }
        : { paidCredits: { decrement: 1 } },
    }),
  ]);

  return { status, token, previewLines };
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

  const previewLines = generation.previewLines as unknown as string[];

  if (generation.status === "unlocked") {
    return {
      status: "unlocked",
      previewLines,
      bios: generation.bios as never,
    };
  }

  return { status: "generated", previewLines };
}

/**
 * Chamado depois que o checkout aprova o pagamento (reference = visitorToken).
 * Idempotente via `BioCreditGrant.paymentId` (unique) — reenvios não
 * duplicam créditos. Libera todas as gerações grátis já feitas pelo
 * visitante e, com consentimento, cria o lead no CRM (só na 1ª compra).
 */
export async function grantCredits(
  input: GrantCreditsInput,
): Promise<GrantCreditsOutput> {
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

  try {
    await prisma.bioCreditGrant.create({
      data: {
        visitorToken: input.visitorToken,
        paymentId: payment.id,
        credits: CREDIT_BATCH,
      },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      // Créditos já concedidos por este pagamento — idempotente.
      return {
        paidCredits: visitor.paidCredits,
        purchaseCount: visitor.purchaseCount,
      };
    }
    throw err;
  }

  const updated = await prisma.bioVisitor.update({
    where: { id: visitor.id },
    data: {
      paidCredits: { increment: CREDIT_BATCH },
      purchaseCount: { increment: 1 },
    },
  });

  await prisma.bioGeneration.updateMany({
    where: { visitorToken: input.visitorToken, status: "generated" },
    data: { status: "unlocked" },
  });

  if (
    input.consent &&
    !visitor.clientId &&
    (input.contactName || input.contactEmail)
  ) {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: input.contactName || "Lead Gerador de Bio",
        contactName: input.contactName || null,
        whatsapp: input.contactWhatsapp || null,
        email: input.contactEmail || null,
        status: "LEAD",
        notes: `Comprou créditos do Gerador de Bio Instagram. Consentimento LGPD: autorizou o contato em ${new Date().toLocaleString("pt-BR")}.`,
      },
    });

    await prisma.deal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: `Gerador de Bio Instagram — ${input.contactName || "lead"}`,
        clientId: client.id,
        stage: "NEW_LEAD",
        source: "Gerador de Bio Instagram",
        interest: "Ferramenta paga — pacote de créditos de bio",
      },
    });

    await prisma.bioVisitor.update({
      where: { id: visitor.id },
      data: { clientId: client.id },
    });

    await triggerAutomationsByType(SPACE, LEAD_NOVO_AUTOMATION_TYPE, {
      clientId: client.id,
      clientName: client.companyName,
      whatsapp: client.whatsapp,
      email: client.email,
      origem: "Gerador de Bio Instagram",
    }).catch(() => {
      // Nunca falha a concessão de créditos por causa da automação.
    });
  }

  return {
    paidCredits: updated.paidCredits,
    purchaseCount: updated.purchaseCount,
  };
}
