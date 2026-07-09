/**
 * Tipos do fluxo de geração + créditos do Gerador de Bio para Instagram.
 * Ver bio-ai/types.ts para o resultado bruto da IA.
 */

import type { BioAiResult, BioGoal, BioStyle } from "@/lib/bio-ai/types";

export interface GenerateBioInput {
  visitorToken: string;
  handle?: string;
  activity: string;
  audience?: string;
  goal: BioGoal;
  style: BioStyle;
}

export type GenerateBioResult =
  | { status: "generated" | "unlocked"; token: string; previewLines: string[] }
  | { status: "limit_reached"; nextPrice: number };

/** Coletado no passo de compra de créditos (junto do e-mail exigido pelo checkout). */
export interface GrantCreditsInput {
  visitorToken: string;
  paymentId: string;
  contactName?: string;
  contactEmail?: string;
  contactWhatsapp?: string;
  consent: boolean;
}

export interface GrantCreditsOutput {
  paidCredits: number;
  purchaseCount: number;
}

export type BioGenerationStatus = "generated" | "unlocked";

export interface BioGenerationView {
  status: BioGenerationStatus;
  previewLines: string[];
  bios?: BioAiResult;
}
