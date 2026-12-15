/**
 * Templates de e-mail da assinatura de plano (site Ultratech, seção Planos).
 * Diferente da intake de projeto: só disparam quando o PAGAMENTO é aprovado
 * (ver Back_end/src/lib/intake/solar-plano-payment.ts), não no cadastro do cliente.
 */

import { escapeHtml } from "@backend/lib/shared/html";

const NAVY = "#0B1F66";

function shell(title: string, inner: string): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif;background:#f4f5f7;color:#1a1a1a;">
  <div style="max-width:600px;margin:0 auto;padding:24px;">
    <div style="background:${NAVY};color:#fff;padding:24px;border-radius:12px 12px 0 0;">
      <h1 style="margin:0;font-size:20px;">${title}</h1>
      <p style="margin:6px 0 0;font-size:13px;opacity:.8;">Ultratech Sistemas · Energia Solar e Engenharia Elétrica</p>
    </div>
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      ${inner}
    </div>
    <p style="text-align:center;font-size:11px;color:#9ca3af;margin-top:16px;">
      Ultratech Sistemas · ultratechsistemas.com.br
    </p>
  </div>
</body></html>`;
}

function row(label: string, value?: string | number | null): string {
  if (value === undefined || value === null || value === "") return "";
  return `<tr>
    <td style="padding:8px 10px;font-weight:bold;color:#555;width:180px;vertical-align:top;">${label}</td>
    <td style="padding:8px 10px;color:#111;">${escapeHtml(String(value))}</td>
  </tr>`;
}

export interface PlanoPaymentEmailData {
  nome: string;
  whatsapp: string | null;
  plano: string;
  ciclo: string;
  valor: number;
}

/** E-mail de confirmação de pagamento para o cliente. */
export function planoPaymentConfirmationEmail(
  d: PlanoPaymentEmailData,
): string {
  const inner = `
    <p style="font-size:15px;">Olá, <strong>${escapeHtml(String(d.nome))}</strong>!</p>
    <p style="font-size:14px;line-height:1.6;">
      Recebemos o pagamento da sua assinatura do <strong>Plano ${escapeHtml(String(d.plano))}</strong> (${d.ciclo}).
      Nossa equipe já foi avisada e vai entrar em contato${d.whatsapp ? ` pelo WhatsApp <strong>${escapeHtml(String(d.whatsapp))}</strong>` : ""}
      em breve para dar sequência.
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:13px;background:#fafafa;border-radius:8px;">
      ${row("Plano", d.plano)}
      ${row("Ciclo", d.ciclo === "anual" ? "Anual" : "Mensal")}
      ${row("Valor pago", `R$ ${d.valor.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`)}
    </table>
    <p style="font-size:13px;color:#666;margin-top:20px;line-height:1.6;">
      Qualquer dúvida, é só responder este e-mail ou falar com a gente no WhatsApp.
      Obrigado por escolher a Ultratech Sistemas! ☀️
    </p>`;
  return shell("Pagamento confirmado", inner);
}

/** E-mail de aviso interno para a Ultratech (nova assinatura paga). */
export function planoUltratechNotificationEmail(
  d: PlanoPaymentEmailData & { email: string; clientId: string },
): string {
  const inner = `
    <p style="font-size:14px;">Uma assinatura de plano foi <strong>paga</strong> pelo site e o cliente já
      está cadastrado no painel (espaço Ultratech).</p>
    <table style="width:100%;border-collapse:collapse;font-size:13px;background:#fafafa;border-radius:8px;">
      ${row("Nome", d.nome)}
      ${row("E-mail", d.email)}
      ${row("WhatsApp", d.whatsapp)}
      ${row("Plano", d.plano)}
      ${row("Ciclo", d.ciclo === "anual" ? "Anual" : "Mensal")}
      ${row("Valor pago", `R$ ${d.valor.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`)}
    </table>
    <p style="font-size:12px;color:#888;margin-top:16px;">
      Abra o painel (espaço Ultratech → Clientes) pra dar sequência com o parceiro.
    </p>`;
  return shell("Nova assinatura de plano paga", inner);
}
