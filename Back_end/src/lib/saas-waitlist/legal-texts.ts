/**
 * Textos de finalidade e de aceite SUGERIDOS para a lista de espera (Feature-058.6;
 * o dono pediu que a sugestão fosse seguida). Módulo puro: a tela do Master usa
 * o botão "Usar texto sugerido" e o servidor continua gravando a versão do aceite
 * (`consentVersion`) a cada mudança de texto, então quem aceitou um texto antigo
 * vê o novo antes de entrar.
 *
 * Princípios (LGPD): finalidade específica, só o necessário (nome, e-mail e
 * interesse), base no consentimento, direito de sair a qualquer momento e prazo
 * de guarda dito claramente. Os textos NÃO prometem o que o sistema não faz.
 * Revisão jurídica final continua sendo do dono antes de abrir a lista.
 */

/** Meses depois de a lista fechar até anonimizar os inscritos (decisão do dono, 2026-11-24). */
export const RETENTION_MONTHS = 3;

export interface SuggestedWaitlistTexts {
  purpose: string;
  consentText: string;
}

export function suggestedWaitlistTexts(
  retentionMonths: number = RETENTION_MONTHS,
): SuggestedWaitlistTexts {
  return {
    purpose:
      "Usamos o seu nome e o seu e-mail apenas para avisar você quando as vagas deste produto abrirem e para enviar o convite de acesso. Não vendemos nem compartilhamos os seus dados com terceiros.",
    consentText: `Li e aceito receber, por e-mail, o aviso e o convite de acesso a este produto da LeadForge Digital. Posso sair da lista quando quiser, pelo link enviado ou pela página de saída. Depois que a lista for encerrada, os meus dados são apagados em até ${retentionMonths} meses.`,
  };
}
