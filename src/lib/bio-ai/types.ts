/**
 * Tipos do Gerador de Bio para Instagram (IA). Ver client.ts para a chamada
 * ao modelo e bio-instagram/ para o fluxo de geração + desbloqueio.
 */

export type BioGoal = "vender_mais" | "seguidores" | "autoridade" | "contatos";

export type BioStyle = "profissional" | "criativa" | "direta" | "elegante";

export interface BioAiInput {
  handle: string;
  activity: string;
  audience?: string;
  goal: BioGoal;
  style: BioStyle;
}

export interface BioVariant {
  /** Rótulo curto exibido ao usuário (ex.: "Profissional", "Persuasiva"). */
  label: string;
  text: string;
}

export interface BioAiResult {
  /** 5 variantes: profissional, persuasiva, criativa, curta, com CTA. */
  variants: BioVariant[];
  emojiSuggestions: string[];
  ctaSuggestion: string;
}
