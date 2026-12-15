/**
 * Templates de e-mail da entrada de projeto de microgeração (site Ultratech).
 * Um para o CLIENTE (confirmação da solicitação) e um para a ULTRATECH
 * (aviso de nova entrada de projeto). HTML simples inline (mesmo estilo dos
 * demais e-mails do projeto).
 */

import type { SolarIntakeInput, SolarIntakeResult } from "./solar-project";
import { escapeHtml } from "@backend/lib/shared/html";

const NAVY = "#0B1F66";
const ORANGE = "#F2531B";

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

/** E-mail de confirmação para o cliente. */
export function clientConfirmationEmail(
  input: SolarIntakeInput,
  result: SolarIntakeResult,
): string {
  const inner = `
    <p style="font-size:15px;">Olá, <strong>${escapeHtml(String(input.nome))}</strong>!</p>
    <p style="font-size:14px;line-height:1.6;">
      Recebemos a sua solicitação de <strong>projeto de microgeração de energia solar</strong>.
      Nossa equipe de engenharia vai analisar os dados e entrar em contato pelo WhatsApp
      <strong>${escapeHtml(String(input.whatsapp))}</strong> para dar sequência à homologação junto à concessionária.
    </p>
    <h2 style="font-size:15px;color:${ORANGE};margin:20px 0 8px;">Resumo da solicitação</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px;background:#fafafa;border-radius:8px;">
      ${row("Potência do sistema", input.potenciaKwp ? `${input.potenciaKwp} kWp` : null)}
      ${row("Concessionária", result.concessionariaNome)}
      ${row("Unidade Consumidora (UC)", input.uc)}
      ${row("Cidade/UF", [input.cidade, input.uf].filter(Boolean).join(" / ") || null)}
      ${row("Documentos anexados", result.documentsSaved ? `${result.documentsSaved} arquivo(s)` : "nenhum")}
    </table>
    <p style="font-size:13px;color:#666;margin-top:20px;line-height:1.6;">
      Se algum dado estiver incorreto, é só responder este e-mail ou falar com a gente no WhatsApp.
      Obrigado por escolher a Ultratech Sistemas! ☀️
    </p>`;
  return shell("Solicitação de projeto recebida", inner);
}

/** E-mail de aviso interno para a Ultratech (nova entrada de projeto). */
export function ultratechNotificationEmail(
  input: SolarIntakeInput,
  result: SolarIntakeResult,
): string {
  const inner = `
    <p style="font-size:14px;">Uma nova solicitação de <strong>microgeração</strong> entrou pelo site e já foi
      criada como projeto no painel (espaço Ultratech).</p>
    <h2 style="font-size:15px;color:${ORANGE};margin:20px 0 8px;">Cliente</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px;background:#fafafa;border-radius:8px;">
      ${row("Nome", input.nome)}
      ${row("Tipo", input.personType === "CNPJ" ? "Pessoa Jurídica (CNPJ)" : "Pessoa Física")}
      ${row("CPF/CNPJ", input.documento)}
      ${row("WhatsApp", input.whatsapp)}
      ${row("E-mail", input.email)}
      ${row("Endereço", [input.endereco, input.numero, input.bairro].filter(Boolean).join(", ") || null)}
      ${row("Cidade/UF", [input.cidade, input.uf].filter(Boolean).join(" / ") || null)}
      ${row("CEP", input.cep)}
    </table>
    <h2 style="font-size:15px;color:${ORANGE};margin:20px 0 8px;">Projeto</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px;background:#fafafa;border-radius:8px;">
      ${row("Título", result.projectTitle)}
      ${row("Concessionária", result.concessionariaNome)}
      ${row("Unidade Consumidora (UC)", input.uc)}
      ${row("Potência", input.potenciaKwp ? `${input.potenciaKwp} kWp` : null)}
      ${row("Classe de ligação", input.classe)}
      ${row("Qtd. módulos", input.qtdModulos)}
      ${row("Modelo do módulo", input.modeloModulo)}
      ${row("Potência do inversor", input.potenciaInversor ? `${input.potenciaInversor} kW` : null)}
      ${row("Modelo do inversor", input.modeloInversor)}
      ${row("Preço estimado (site)", input.precoEstimado ? `R$ ${input.precoEstimado}` : null)}
      ${row("Cupom", input.cupom)}
      ${row("Documentos anexados", `${result.documentsSaved} arquivo(s)`)}
      ${row("Observações", input.observacoes)}
    </table>
    <p style="font-size:12px;color:#888;margin-top:16px;">
      Abra o painel para dar sequência: fluxo GD / Homologação, etapa inicial de Coleta de Documentos.
    </p>`;
  return shell("Nova solicitação de microgeração", inner);
}
