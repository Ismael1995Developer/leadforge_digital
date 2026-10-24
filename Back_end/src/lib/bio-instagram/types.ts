/**
 * Tipos do fluxo de exemplo (grátis, sem IA) + geração real (paga) do
 * Gerador de Bio para Instagram. Ver bio-ai/types.ts para o resultado bruto
 * da IA — o mesmo formato é reaproveitado pelos exemplos curados por nicho.
 */

import type { BioAiResult, BioGoal, BioStyle } from "@backend/lib/bio-ai/types";

export type BioNiche =
  | "advocacia"
  | "beleza"
  | "fitness"
  | "consultoria"
  | "geral";

export interface GenerateBioInput {
  visitorToken: string;
  niche: BioNiche;
  handle?: string;
  activity: string;
  audience?: string;
  goal: BioGoal;
  style: BioStyle;
}

export type GenerateBioResult =
  | { status: "unlocked"; token: string }
  | {
      status: "example";
      niche: BioNiche;
      label: string;
      bios: BioAiResult;
      nextPrice: number;
    };

/** Coletado no passo de pagamento (junto do e-mail exigido pelo checkout). */
export interface DesbloquearInput {
  visitorToken: string;
  paymentId: string;
  handle?: string;
  activity: string;
  audience?: string;
  goal: BioGoal;
  style: BioStyle;
  contactName?: string;
  contactEmail?: string;
  contactWhatsapp?: string;
  consent: boolean;
}

export interface DesbloquearOutput {
  token: string;
}

export interface BioGenerationView {
  bios: BioAiResult;
}
