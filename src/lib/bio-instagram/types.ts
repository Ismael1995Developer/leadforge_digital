/**
 * Tipos do fluxo de geração + desbloqueio do Gerador de Bio para Instagram.
 * Ver bio-ai/types.ts para o resultado bruto da IA.
 */

import type { BioAiResult, BioGoal, BioStyle } from "@/lib/bio-ai/types";

export interface GenerateBioInput {
  handle?: string;
  activity: string;
  audience?: string;
  goal: BioGoal;
  style: BioStyle;
}

export interface GenerateBioOutput {
  token: string;
  previewLines: string[];
}

/** Coletado no passo de desbloqueio (junto do e-mail exigido pelo checkout). */
export interface RegisterContactInput {
  contactName?: string;
  contactEmail?: string;
  contactWhatsapp?: string;
  consent: boolean;
}

export type BioGenerationStatus = "generated" | "unlocked";

export interface BioGenerationView {
  status: BioGenerationStatus;
  previewLines: string[];
  bios?: BioAiResult;
}
