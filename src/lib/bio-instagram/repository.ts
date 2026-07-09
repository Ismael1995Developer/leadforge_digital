/**
 * Fluxo do Gerador de Bio para Instagram: gera as bios via IA (bio-ai),
 * guarda uma prévia mascarada + o resultado completo (nunca exposto antes do
 * pagamento) e libera o resultado quando existir um Payment aprovado
 * referenciando o token — reaproveita o gateway de pagamentos já existente
 * (o checkout chama /api/pagamentos/criar direto, sem rota nova aqui).
 * O contato (nome/e-mail/WhatsApp) é coletado só no passo de desbloqueio
 * (junto do e-mail que o checkout já exige) — ver registerContact.
 */

import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { NotFoundError } from "@/lib/api";
import { generateBios } from "@/lib/bio-ai/client";
import { triggerAutomationsByType } from "@/lib/automacoes/repository";
import { LEAD_NOVO_AUTOMATION_TYPE } from "@/lib/automacoes/types";
import type {
  GenerateBioInput,
  GenerateBioOutput,
  RegisterContactInput,
  BioGenerationView,
} from "./types";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const PREVIEW_LINE_MAX = 42;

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

export async function createGeneration(
  input: GenerateBioInput,
): Promise<GenerateBioOutput> {
  const result = await generateBios({
    handle: input.handle || "@seuperfil",
    activity: input.activity,
    audience: input.audience || undefined,
    goal: input.goal,
    style: input.style,
  });

  const previewLines = buildPreviewLines(result.variants[0]?.text ?? "");
  const token = crypto.randomUUID();

  await prisma.bioGeneration.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      handle: input.handle || null,
      activity: input.activity,
      audience: input.audience || null,
      goal: input.goal,
      style: input.style,
      previewLines,
      bios: result as unknown as object,
      token,
    },
  });

  return { token, previewLines };
}

/**
 * Chamado no passo de desbloqueio (antes do checkout). Se `consent` for
 * true, cria o lead (Client + Deal) no CRM — idempotente: se a geração já
 * tiver um `clientId`, não duplica ao ser chamado de novo.
 */
export async function registerContact(
  token: string,
  input: RegisterContactInput,
): Promise<void> {
  const generation = await prisma.bioGeneration.findFirst({
    where: { token, tenantId: TENANT_ID, space: SPACE },
    select: { id: true, clientId: true, handle: true, goal: true, style: true },
  });
  if (!generation) {
    throw new NotFoundError("Geração não encontrada.");
  }
  if (!input.consent || generation.clientId) return;
  if (!input.contactName && !input.contactEmail) return;

  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName:
        input.contactName || generation.handle || "Lead Gerador de Bio",
      contactName: input.contactName || null,
      whatsapp: input.contactWhatsapp || null,
      email: input.contactEmail || null,
      instagram: generation.handle || null,
      status: "LEAD",
      notes: `Comprou o Gerador de Bio Instagram (objetivo: ${generation.goal}, estilo: ${generation.style}). Consentimento LGPD: autorizou o contato em ${new Date().toLocaleString("pt-BR")}.`,
    },
  });

  await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Gerador de Bio Instagram — ${input.contactName || generation.handle || "lead"}`,
      clientId: client.id,
      stage: "NEW_LEAD",
      source: "Gerador de Bio Instagram",
      interest: "Ferramenta paga — gerador de bio (R$ 4,90)",
    },
  });

  await prisma.bioGeneration.update({
    where: { id: generation.id },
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

  const approvedPayment = await prisma.payment.findFirst({
    where: {
      reference: token,
      space: SPACE,
      status: "approved",
    },
    select: { id: true },
  });

  if (!approvedPayment) {
    return { status: "generated", previewLines };
  }

  await prisma.bioGeneration.update({
    where: { id: generation.id },
    data: { status: "unlocked" },
  });

  return { status: "unlocked", previewLines, bios: generation.bios as never };
}
