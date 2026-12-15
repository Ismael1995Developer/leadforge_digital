/**
 * Templates de e-mail do formulário de contato do site Ultratech — mesmo
 * estilo de `servico-emails.ts`. Todo valor vindo do formulário passa por
 * `escapeHtml`: ninguém injeta link, imagem ou HTML na caixa da Ultratech nem
 * na confirmação enviada ao cliente.
 */

import { escapeHtml } from "@backend/lib/shared/html";
import type {
  ContatoUltratechInput,
  ContatoUltratechResult,
} from "./contato-ultratech";

const NAVY = "#0B1F66";
const ORANGE = "#F2531B";

function esc(value: string | null | undefined): string {
  return escapeHtml(String(value ?? ""));
}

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

function row(label: string, value?: string | null): string {
  if (value === undefined || value === null || value === "") return "";
  return `<tr>
    <td style="padding:8px 10px;font-weight:bold;color:#555;width:180px;vertical-align:top;">${label}</td>
    <td style="padding:8px 10px;color:#111;white-space:pre-wrap;">${esc(value)}</td>
  </tr>`;
}

/** Confirmação para quem escreveu (marca Ultratech). */
export function contatoClientConfirmationEmail(
  input: ContatoUltratechInput,
  result: ContatoUltratechResult,
): string {
  const inner = `
    <p style="font-size:15px;">Olá, <strong>${esc(input.responsavel)}</strong>!</p>
    <p style="font-size:14px;line-height:1.6;">
      Recebemos o seu contato sobre <strong>${esc(result.servicoLabel)}</strong>.
      Nossa equipe de engenharia vai analisar a mensagem e retornar pelo telefone
      <strong>${esc(input.telefone)}</strong> ou por este e-mail.
    </p>
    <p style="font-size:13px;color:#666;margin-top:20px;line-height:1.6;">
      Se algum dado estiver incorreto, é só responder este e-mail.
      Obrigado por escolher a Ultratech Sistemas! ⚡
    </p>`;
  return shell("Contato recebido", inner);
}

/** Aviso interno para a Ultratech (novo contato pelo site). */
export function contatoUltratechNotificationEmail(
  input: ContatoUltratechInput,
  result: ContatoUltratechResult,
  receivedAt: Date,
): string {
  const inner = `
    <p style="font-size:14px;">Um novo contato sobre <strong>${esc(result.servicoLabel)}</strong> chegou pelo
      formulário do site e já foi criado como projeto no painel (espaço Ultratech).</p>
    <h2 style="font-size:15px;color:${ORANGE};margin:20px 0 8px;">Empresa e contato</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px;background:#fafafa;border-radius:8px;">
      ${row("Empresa/Integrador", input.empresa)}
      ${row("Responsável", input.responsavel)}
      ${row("Cargo", input.cargo)}
      ${row("Telefone", input.telefone)}
      ${row("E-mail", input.email)}
      ${row("CPF/CNPJ", input.cpfCnpj)}
      ${row("Cidade/UF", `${input.cidade} / ${input.estado}`)}
    </table>
    <h2 style="font-size:15px;color:${ORANGE};margin:20px 0 8px;">Pedido</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px;background:#fafafa;border-radius:8px;">
      ${row("Tipo de cliente", input.tipoCliente)}
      ${row("Serviço", input.tipoServico)}
      ${row("Potência estimada", input.potencia ? `${input.potencia} kWp` : null)}
      ${row("Concessionária", input.concessionaria)}
      ${row("Descrição", input.descricaoProjeto)}
      ${row("Projeto criado", result.projectTitle)}
      ${row("Recebido em", receivedAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }))}
    </table>
    <p style="font-size:12px;color:#166534;margin-top:16px;">✅ O contato autorizou o uso dos dados conforme a LGPD.</p>
    <p style="font-size:12px;color:#888;margin-top:8px;">
      Abra o painel para dar sequência: aba Projetos, quadro correspondente ao serviço.
    </p>`;
  return shell("Novo contato pelo site", inner);
}
