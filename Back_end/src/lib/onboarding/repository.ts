/**
 * Repositório do Onboarding — cria Client + Deal + OnboardingSubmission numa
 * transação (alternativa mais completa ao "Novo lead" simples do CRM) e
 * gerencia os 2 anexos possíveis (logotipo, materiais).
 */

import { prisma } from "@backend/lib/prisma";
import type { OnboardingDocument, OnboardingSubmission } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import { saveUpload } from "@backend/lib/uploads/storage";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { DEAL_CREATED_AUTOMATION_TYPE } from "@backend/lib/automacoes/types";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import type {
  OnboardingAnswers,
  OnboardingDocumentDTO,
  OnboardingSubmissionDTO,
} from "./types";
import type { OnboardingCreateInput } from "./validation";

const TENANT_ID = "leadforge";
const FILE_KINDS = ["logotipo", "materiais"] as const;
type FileKind = (typeof FILE_KINDS)[number];

type SubmissionWithRelations = OnboardingSubmission & {
  documents: OnboardingDocument[];
  client?: { companyName: string } | null;
};

function toDocumentDTO(d: OnboardingDocument): OnboardingDocumentDTO {
  return { ...d, createdAt: d.createdAt.toISOString() };
}

function toSubmissionDTO(
  s: SubmissionWithRelations,
  dealTitle?: string | null,
): OnboardingSubmissionDTO {
  return {
    ...s,
    answers: (s.answers ?? {}) as OnboardingAnswers,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    documents: s.documents.map(toDocumentDTO),
    clientName: s.client?.companyName ?? null,
    dealTitle: dealTitle ?? null,
  };
}

/**
 * Cria Negócio (Novo Lead) + o diagnóstico completo, atômico. O Cliente é
 * reaproveitado quando `input.clientId` vem preenchido (onboarding vinculado
 * a um cliente já existente do CRM, ver OnboardingForm/ClientLinkPicker) —
 * senão cria um Cliente (LEAD) novo, como sempre foi.
 */
export async function createOnboarding(
  input: OnboardingCreateInput,
  userId?: string,
): Promise<OnboardingSubmissionDTO> {
  const space = await getActiveSpaceId();
  const { answers, clientId: linkClientId, ...clientFields } = input;
  const pipeline = await getDefaultPipeline(TENANT_ID, space);
  const initialStage =
    pipeline.stages.find((s) => s.isInitial) ?? pipeline.stages[0];

  const submission = await prisma.$transaction(async (tx) => {
    let clientId: string;
    if (linkClientId) {
      const existing = await tx.client.findFirst({
        where: {
          id: linkClientId,
          tenantId: TENANT_ID,
          space,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!existing) throw new NotFoundError("Cliente não encontrado");
      clientId = existing.id;
    } else {
      const client = await tx.client.create({
        data: {
          tenantId: TENANT_ID,
          space,
          companyName: clientFields.companyName,
          contactName: clientFields.contactName ?? null,
          whatsapp: clientFields.whatsapp ?? null,
          email: clientFields.email ?? null,
          website: clientFields.website ?? null,
          instagram: clientFields.instagram ?? null,
          facebook: clientFields.facebook ?? null,
          linkedin: clientFields.linkedin ?? null,
          segment: clientFields.segment ?? null,
          status: "LEAD",
          createdById: userId ?? null,
        },
      });
      clientId = client.id;
    }

    const position = await tx.deal.count({
      where: {
        tenantId: TENANT_ID,
        space,
        stageId: initialStage?.id,
        deletedAt: null,
      },
    });
    const deal = await tx.deal.create({
      data: {
        tenantId: TENANT_ID,
        space,
        title: `Onboarding — ${clientFields.companyName}`,
        clientId,
        stage: "NEW_LEAD",
        pipelineId: pipeline.id,
        stageId: initialStage?.id,
        source: "Onboarding",
        position,
        createdById: userId ?? null,
      },
    });

    const created = await tx.onboardingSubmission.create({
      data: {
        tenantId: TENANT_ID,
        space,
        clientId,
        dealId: deal.id,
        answers,
        createdById: userId ?? null,
      },
      include: { documents: true, client: { select: { companyName: true } } },
    });

    return toSubmissionDTO(created, deal.title);
  });

  // Fora da transação (dispara webhook — I/O de rede não deve segurar o
  // commit). Cria negócio como o "Novo lead" do CRM (createDeal), então
  // dispara a mesma automação (CRM Fase 6) — sem isso, onboarding era o
  // único caminho de criação de negócio sem nenhum aviso de automação.
  // Paridade com createDeal: também registra deal.created na trilha
  // comercial (sem SMTP novo nesta etapa).
  if (submission.dealId) {
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space,
      type: "deal.created",
      message: `Negócio "${submission.dealTitle ?? "Onboarding"}" criado${submission.clientName ? ` (${submission.clientName})` : ""} (onboarding).`,
      dealId: submission.dealId,
      userId,
    });
    await triggerAutomationsByType(space, DEAL_CREATED_AUTOMATION_TYPE, {
      dealId: submission.dealId,
      title: submission.dealTitle,
      clientName: submission.clientName,
    });
  }

  return submission;
}

export async function getOnboarding(
  id: string,
): Promise<OnboardingSubmissionDTO | null> {
  const space = await getActiveSpaceId();
  const s = await prisma.onboardingSubmission.findFirst({
    where: { id, tenantId: TENANT_ID, space },
    include: { documents: true, client: { select: { companyName: true } } },
  });
  if (!s) return null;
  const deal = s.dealId
    ? await prisma.deal.findUnique({
        where: { id: s.dealId },
        select: { title: true },
      })
    : null;
  return toSubmissionDTO(s, deal?.title);
}

/** Busca a submissão pelo negócio (usada no detalhe do Deal no board). */
export async function getOnboardingByDealId(
  dealId: string,
): Promise<OnboardingSubmissionDTO | null> {
  const space = await getActiveSpaceId();
  const s = await prisma.onboardingSubmission.findFirst({
    where: { dealId, tenantId: TENANT_ID, space },
    include: { documents: true, client: { select: { companyName: true } } },
  });
  if (!s) return null;
  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { title: true },
  });
  return toSubmissionDTO(s, deal?.title);
}

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB

export async function addOnboardingDocument(
  submissionId: string,
  file: File,
  kind: string,
): Promise<OnboardingDocumentDTO> {
  if (!FILE_KINDS.includes(kind as FileKind)) {
    throw new BadRequestError("Tipo de arquivo inválido.");
  }
  if (file.size === 0) throw new BadRequestError("Arquivo vazio.");
  if (file.size > MAX_BYTES) {
    throw new BadRequestError("Arquivo acima do limite de 15 MB.");
  }

  const space = await getActiveSpaceId();
  const submission = await prisma.onboardingSubmission.findFirst({
    where: { id: submissionId, tenantId: TENANT_ID, space },
    select: { id: true },
  });
  if (!submission) throw new NotFoundError("Onboarding não encontrado");

  const saved = await saveUpload(file, `onboarding/${submissionId}`);
  const doc = await prisma.onboardingDocument.create({
    data: {
      submissionId,
      kind,
      fileName: saved.fileName,
      filePath: saved.filePath,
      mimeType: saved.mimeType,
      size: saved.size,
    },
  });
  return toDocumentDTO(doc);
}

export async function getOnboardingDocumentForDownload(
  docId: string,
): Promise<{ doc: OnboardingDocument } | null> {
  const space = await getActiveSpaceId();
  const doc = await prisma.onboardingDocument.findFirst({
    where: { id: docId, submission: { tenantId: TENANT_ID, space } },
  });
  return doc ? { doc } : null;
}

/**
 * Logotipo mais recente do cliente (dentre todas as submissões de
 * Onboarding vinculadas a ele) — única fonte de "logo do cliente" hoje, já
 * que `Client` não tem campo próprio de logo. Usado pela exportação do
 * Planejamento Editorial (ver `pdf-assets.ts`).
 */
export async function getClientLatestLogo(
  clientId: string,
): Promise<{ filePath: string; mimeType: string } | null> {
  const space = await getActiveSpaceId();
  const doc = await prisma.onboardingDocument.findFirst({
    where: {
      kind: "logotipo",
      submission: { clientId, tenantId: TENANT_ID, space },
    },
    orderBy: { createdAt: "desc" },
    select: { filePath: true, mimeType: true },
  });
  return doc ?? null;
}
