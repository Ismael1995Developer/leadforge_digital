/**
 * Tipos do módulo de Onboarding (diagnóstico técnico de negócio, no CRM).
 */

import type { OnboardingDocument, OnboardingSubmission } from "@prisma/client";

export type OnboardingAnswerValue = string | string[];
export type OnboardingAnswers = Record<string, OnboardingAnswerValue>;

/** Anexo (logotipo/materiais) serializado para a UI. */
export interface OnboardingDocumentDTO extends Omit<
  OnboardingDocument,
  "createdAt"
> {
  createdAt: string;
}

/** Submissão serializada para a UI (datas em ISO, answers tipado). */
export interface OnboardingSubmissionDTO extends Omit<
  OnboardingSubmission,
  "answers" | "createdAt" | "updatedAt"
> {
  answers: OnboardingAnswers;
  createdAt: string;
  updatedAt: string;
  documents: OnboardingDocumentDTO[];
  clientName?: string | null;
  dealTitle?: string | null;
}
