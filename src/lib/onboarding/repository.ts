/**
 * Repositório do Onboarding — diagnóstico de negócio preso a um Cliente já
 * existente (preenchido depois que o cliente vira ativo; vive na ficha do
 * cliente, base pros projetos). NÃO cria cliente nem negócio no CRM. Cobre
 * criar/editar/ler o diagnóstico e os 2 anexos possíveis (logotipo, materiais).
 */

import { prisma } from "@/lib/prisma";
import type { OnboardingDocument, OnboardingSubmission } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { saveUpload } from "@/lib/uploads/storage";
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
 * Cria o diagnóstico de onboarding preso a um Cliente já existente. Não cria
 * cliente nem negócio — o onboarding é feito depois que o cliente vira ativo e
 * mora na ficha dele. Um cliente costuma ter um único onboarding (a UI só cria
 * quando ainda não existe; senão edita — ver updateOnboarding).
 */
export async function createOnboarding(
  input: OnboardingCreateInput,
  userId?: string,
): Promise<OnboardingSubmissionDTO> {
  const space = await getActiveSpaceId();
  const { answers, clientId } = input;

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const created = await prisma.onboardingSubmission.create({
    data: {
      tenantId: TENANT_ID,
      space,
      clientId: client.id,
      answers,
      createdById: userId ?? null,
    },
    include: { documents: true, client: { select: { companyName: true } } },
  });
  return toSubmissionDTO(created);
}

/** Atualiza as respostas de um diagnóstico já existente (editar na ficha). */
export async function updateOnboarding(
  id: string,
  answers: OnboardingAnswers,
): Promise<OnboardingSubmissionDTO> {
  const space = await getActiveSpaceId();
  const existing = await prisma.onboardingSubmission.findFirst({
    where: { id, tenantId: TENANT_ID, space },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Onboarding não encontrado");

  const updated = await prisma.onboardingSubmission.update({
    where: { id },
    data: { answers },
    include: { documents: true, client: { select: { companyName: true } } },
  });
  return toSubmissionDTO(updated);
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

/** Diagnóstico de um cliente (o mais recente), usado na aba Onboarding da ficha. */
export async function getOnboardingByClientId(
  clientId: string,
): Promise<OnboardingSubmissionDTO | null> {
  const space = await getActiveSpaceId();
  const s = await prisma.onboardingSubmission.findFirst({
    where: { clientId, tenantId: TENANT_ID, space },
    include: { documents: true, client: { select: { companyName: true } } },
    orderBy: { createdAt: "desc" },
  });
  return s ? toSubmissionDTO(s) : null;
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
