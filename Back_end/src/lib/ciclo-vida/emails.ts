/**
 * E-mails do ciclo de vida — renderização PURA (sem banco). Um e-mail por
 * transição de estado; quem decide QUANDO enviar é `repository.ts`.
 *
 * Os links chegam prontos: WhatsApp de `PLATAFORMA.whatsapp`, pagamento pelo
 * link público da fatura (`/cobranca/[token]`), plataforma pelo link
 * configurado no pacote. Nada de telefone ou URL fixo aqui.
 */

import { coBrandHeaderHtml } from "@backend/lib/marca/co-brand";
import { formatChargeAmount } from "@backend/lib/cobranca/emails";
import { escapeHtml } from "@backend/lib/shared/html";
import {
  emailButton,
  emailCard,
  emailInfoRow,
  emailInfoTable,
  emailShell,
} from "@backend/lib/email/layout/shell";
import type { CustomerLifecycleState } from "./types";

export interface LifecycleEmailParams {
  state: CustomerLifecycleState;
  brandName: string;
  spaceLogoUrl?: string | null;
  clientName: string | null;
  /** Nome comercial do produto (ex.: LeadForge Flow). */
  productName: string;
  /** TRIAL: duração do teste e quando termina (dd/mm/aaaa). */
  trialDays?: number;
  trialEndsOn?: string | null;
  /** Fatura que o cliente precisa pagar (estados de pagamento). */
  amount?: number | null;
  dueDate?: string | null;
  paymentUrl?: string | null;
  whatsappUrl: string;
  /** ACTIVE: link de acesso configurado no pacote; sem ele, sem botão. */
  platformUrl?: string | null;
}

export function lifecycleEmailSubject(
  state: CustomerLifecycleState,
  trialDays = 7,
): string {
  switch (state) {
    case "TRIAL":
      return `Seu teste de ${trialDays} dias começou`;
    case "AWAITING_PAYMENT":
      return "Seu período de teste terminou";
    case "ACTIVE":
      return "Pagamento confirmado — acesso ativo";
    case "GRACE_PERIOD":
      return "Identificamos uma pendência no pagamento";
    // Até o PR 4B a restrição na plataforma é manual: o assunto nunca afirma
    // que o acesso já foi limitado ou suspenso lá.
    case "READ_ONLY":
      return "Pagamento em atraso: regularize para evitar a limitação do acesso";
    case "SUSPENDED":
      return "Assinatura suspensa por falta de pagamento";
    case "CANCELLED":
      return "Sua assinatura foi encerrada";
  }
}

function paragraph(text: string): string {
  return `<p style="font-size:14px;line-height:1.6;">${text}</p>`;
}

function chargeTable(params: LifecycleEmailParams): string {
  const rows = [
    params.amount != null
      ? emailInfoRow(
          "Valor",
          `<strong>${formatChargeAmount(params.amount)}</strong>`,
        )
      : "",
    params.dueDate
      ? emailInfoRow("Vencimento", escapeHtml(params.dueDate))
      : "",
  ].join("");
  return rows ? emailInfoTable(rows) : "";
}

/** Botão de pagamento; sem link, cai no atendimento (nunca um botão vazio). */
function payButton(params: LifecycleEmailParams, label: string): string {
  return params.paymentUrl
    ? emailButton(escapeHtml(params.paymentUrl), label)
    : emailButton(escapeHtml(params.whatsappUrl), "Falar com atendimento");
}

function body(params: LifecycleEmailParams): string {
  const product = `<strong>${escapeHtml(params.productName)}</strong>`;
  const greeting = params.clientName
    ? `Olá, <strong>${escapeHtml(params.clientName)}</strong>!`
    : "Olá!";
  const intro = `<p style="font-size:15px;">${greeting}</p>`;

  switch (params.state) {
    case "TRIAL":
      return [
        intro,
        paragraph(
          `Seu teste grátis do ${product} está liberado. Aproveite os ${params.trialDays ?? 7} dias para conhecer a plataforma.`,
        ),
        params.trialEndsOn
          ? emailInfoTable(
              emailInfoRow("Teste até", escapeHtml(params.trialEndsOn)),
            )
          : "",
        paragraph("Ficou com alguma dúvida? Fale com a gente pelo WhatsApp."),
        emailButton(
          escapeHtml(params.whatsappUrl),
          "Tirar dúvidas no WhatsApp",
        ),
      ].join("");
    case "AWAITING_PAYMENT":
      return [
        intro,
        paragraph(
          `O seu período de teste do ${product} terminou. Para continuar usando, faça o pagamento da primeira mensalidade.`,
        ),
        chargeTable(params),
        payButton(params, "Pagar agora"),
        emailCard(
          "Se o pagamento não for confirmado até o vencimento, o acesso será limitado.",
          "highlight",
        ),
      ].join("");
    case "ACTIVE":
      return [
        intro,
        paragraph(
          `Recebemos o seu pagamento. O seu acesso ao ${product} está ativo.`,
        ),
        params.platformUrl
          ? emailButton(escapeHtml(params.platformUrl), "Acessar plataforma")
          : "",
      ].join("");
    case "GRACE_PERIOD":
      return [
        intro,
        paragraph(
          `Identificamos uma mensalidade do ${product} em aberto. O acesso continua normal por enquanto — regularize para evitar limitações.`,
        ),
        chargeTable(params),
        payButton(params, "Regularizar pagamento"),
      ].join("");
    case "READ_ONLY":
      return [
        intro,
        paragraph(
          `A mensalidade do ${product} segue em aberto. A limitação do seu acesso está pendente: regularize agora para evitar que ele passe a ser somente leitura (consulta, sem alterações).`,
        ),
        chargeTable(params),
        payButton(params, "Regularizar agora"),
        emailCard(
          "Sem a regularização, a assinatura será suspensa.",
          "highlight",
        ),
      ].join("");
    case "SUSPENDED":
      // Fato: a assinatura está suspensa na LeadForge. Pendente: a restrição
      // do acesso na plataforma (manual até o PR 4B) — nunca afirmada.
      return [
        intro,
        paragraph(
          `Por falta de pagamento, a sua assinatura do ${product} está suspensa na ${escapeHtml(params.brandName)}.`,
        ),
        paragraph(
          "A restrição do acesso à plataforma ainda está pendente e pode ser aplicada a qualquer momento. Regularize para evitar a interrupção. Os seus dados continuam guardados.",
        ),
        chargeTable(params),
        payButton(params, "Reativar minha assinatura"),
        paragraph(
          "Assim que o pagamento for confirmado, a assinatura volta a ficar ativa.",
        ),
      ].join("");
    case "CANCELLED":
      return [
        intro,
        paragraph(`A sua assinatura do ${product} foi encerrada.`),
        paragraph("Quer voltar ou tem alguma dúvida? Fale com o atendimento."),
        emailButton(escapeHtml(params.whatsappUrl), "Falar com atendimento"),
      ].join("");
  }
}

export function lifecycleEmail(params: LifecycleEmailParams): {
  subject: string;
  html: string;
} {
  const subject = lifecycleEmailSubject(params.state, params.trialDays);
  const headerHtml = coBrandHeaderHtml({
    spaceName: params.brandName,
    spaceLogoUrl: params.spaceLogoUrl ?? null,
    clientName: params.clientName,
    clientLogoUrl: null,
  });
  return {
    subject,
    html: emailShell(headerHtml, escapeHtml(subject), body(params)),
  };
}

/** Link de WhatsApp (formato wa.me) com mensagem pronta. */
export function whatsappLink(phone: string, message: string): string {
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}
