/**
 * E-mails do módulo de Tickets — HTML PURO branded por espaço (sem dependências
 * de runtime). Usado pela rota pública /api/chamados:
 *  - renderRequesterEmail: confirmação de abertura para quem abriu o chamado.
 *  - renderTeamEmail: aviso de novo chamado para a equipe triar.
 * A marca (logo/cor) vem da TicketFormConfig do espaço.
 */

import type { Ticket } from "@prisma/client";
import { PRIORITY_LABELS } from "@/lib/tarefas/types";
import { PROJECT_COMPLEXITY_LABELS } from "@/lib/planejamentos/complexity-labels";
import { labelOf, type TicketFormConfig } from "./form-config";
import { displayProtocol } from "./protocol";

/** Escapa texto para inserção segura em HTML. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtDate(d: Date | null): string {
  if (!d) return "—";
  return d.toLocaleDateString("pt-BR");
}

function fullAddress(t: Ticket): string {
  const line1 = [t.address, t.addressNumber].filter(Boolean).join(", ");
  const line2 = [t.neighborhood, t.city, t.state].filter(Boolean).join(" · ");
  const parts = [line1, t.complement, line2, t.cep].filter(Boolean);
  return parts.length ? parts.join(" — ") : "";
}

export function requesterSubject(t: Ticket, cfg: TicketFormConfig): string {
  return `[${cfg.brand.name}] Chamado ${t.code} recebido`;
}

export function teamSubject(t: Ticket, cfg: TicketFormConfig): string {
  const pr = PRIORITY_LABELS[t.priority];
  return `Novo chamado ${t.code} (${pr}) — ${cfg.brand.name}`;
}

/** Cabeçalho com gradiente da marca + logo (ou badge de texto). */
function header(cfg: TicketFormConfig, eyebrow: string): string {
  const { brand } = cfg;
  const badge = brand.logoUrl
    ? `<img src="${esc(brand.logoUrl)}" alt="${esc(brand.name)}" height="40" style="display:block;max-height:40px;" />`
    : `<div style="display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:10px;background:rgba(255,255,255,.18);font-size:18px;font-weight:700;">${esc(brand.initial)}</div>`;
  return `
    <div style="background:linear-gradient(135deg,${brand.color},${brand.colorTo});color:#fff;padding:22px 24px;border-radius:12px 12px 0 0;">
      <table role="presentation" width="100%"><tr>
        <td style="vertical-align:middle;width:48px;">${badge}</td>
        <td style="vertical-align:middle;padding-left:10px;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:1px;opacity:.9;">${esc(eyebrow)}</div>
          <div style="font-size:18px;font-weight:700;">${esc(brand.name)}</div>
        </td>
      </tr></table>
    </div>`;
}

/** Linha rótulo/valor de uma tabela de detalhes. */
function row(label: string, value: string): string {
  if (!value) return "";
  return `
    <tr>
      <td style="padding:8px 0;color:#6b7280;font-size:13px;width:150px;vertical-align:top;">${esc(label)}</td>
      <td style="padding:8px 0;color:#111827;font-size:13px;vertical-align:top;">${esc(value)}</td>
    </tr>`;
}

function detailsTable(t: Ticket, cfg: TicketFormConfig): string {
  return `
    <table role="presentation" width="100%" style="border-collapse:collapse;">
      ${row("Tipo", labelOf(cfg.types, t.type))}
      ${row("Categoria", labelOf(cfg.categories, t.category))}
      ${row("Prioridade", PRIORITY_LABELS[t.priority])}
      ${row("Prazo desejado", fmtDate(t.desiredDate))}
      ${row("Solicitante", t.requesterName)}
      ${row("E-mail", t.requesterEmail)}
      ${row("Telefone", t.requesterPhone ?? "")}
      ${row("Endereço", fullAddress(t))}
    </table>`;
}

function descriptionBlock(t: Ticket, color: string): string {
  if (!t.description) return "";
  return `
    <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:22px 0 6px;">Descrição</h2>
    <div style="background:#f9fafb;border-left:3px solid ${color};border-radius:6px;padding:12px 14px;color:#374151;font-size:14px;white-space:pre-wrap;">${esc(t.description)}</div>`;
}

function shell(inner: string): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <div style="max-width:640px;margin:0 auto;padding:24px;">${inner}</div>
</body>
</html>`;
}

function money(cents: number | null): string {
  if (cents == null) return "—";
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function minutesLabel(minutes: number | null): string {
  if (minutes == null) return "—";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h${String(rest).padStart(2, "0")}`;
}

export function triageSubject(t: Ticket, cfg: TicketFormConfig): string {
  return `[${cfg.brand.name}] Chamado ${t.code} analisado`;
}

/**
 * O ÚNICO e-mail que o solicitante recebe.
 *
 * Nada é enviado na abertura: a tela já confirma o código, e um segundo
 * e-mail só para dizer "recebemos" treina a pessoa a ignorar a mensagem que
 * de fato importa. Este aqui sai quando a triagem termina e carrega a
 * análise, a estimativa e — quando a exposição passa do limite — os próprios
 * botões de decisão. Nunca existe um segundo e-mail só para aprovação.
 */
export function renderTriageEmail(
  t: Ticket,
  cfg: TicketFormConfig,
  options: {
    /** URL do link de aprovação; presente só quando exige aprovação. */
    approvalUrl?: string | null;
  } = {},
): string {
  const billable = t.billable === true;
  const needsApproval = Boolean(options.approvalUrl);

  // O que a triagem concluiu, em texto. Deliberadamente SEM posição na fila
  // e SEM data de atendimento: nada no sistema decide essas duas coisas
  // nesta etapa, e escrevê-las aqui seria inventar uma promessa que ninguém
  // registrou nem pode cumprir.
  const situacao = `
    <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:22px 0 6px;">Situação</h2>
    <table role="presentation" width="100%" style="border-collapse:collapse;">
      ${row("Número da OS", displayProtocol(t))}
      ${row("Situação", needsApproval ? "Analisado — aguardando sua autorização" : "Analisado e liberado para execução")}
      ${row("Complexidade", t.complexity ? PROJECT_COMPLEXITY_LABELS[t.complexity] : "")}
      ${row("Tempo estimado", minutesLabel(t.estimatedMinutes))}
    </table>`;

  const valores = billable
    ? `
    <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:22px 0 6px;">Estimativa</h2>
    <table role="presentation" width="100%" style="border-collapse:collapse;">
      ${row("Valor/hora", money(t.hourlyRateCentsSnapshot))}
      ${row("Valor estimado", money(t.estimatedAmountCents))}
    </table>
    <p style="margin:10px 0 0;font-size:12px;color:#6b7280;">
      O faturamento final considera as <strong>horas efetivamente executadas</strong> — a estimativa acima é uma previsão, não o valor fechado.
    </p>`
    : `
    <p style="margin:22px 0 0;font-size:14px;color:#374151;">
      Este chamado <strong>não gera cobrança</strong>.
    </p>`;

  const exposicao =
    needsApproval && billable
      ? `
    <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:22px 0 6px;">Por que pedimos sua aprovação</h2>
    <table role="presentation" width="100%" style="border-collapse:collapse;">
      ${row("Chamados em aberto hoje", money(t.exposureAtTriageCents))}
      ${row("Este chamado", money(t.estimatedAmountCents))}
      ${row(
        "Total previsto",
        money((t.exposureAtTriageCents ?? 0) + (t.estimatedAmountCents ?? 0)),
      )}
      ${row("Limite combinado", money(t.exposureLimitCentsSnapshot))}
    </table>`
      : "";

  const acoes = options.approvalUrl
    ? `
    <p style="margin:24px 0 0;text-align:center;">
      <a href="${esc(options.approvalUrl)}&decisao=aprovar" style="display:inline-block;background:${cfg.brand.color};color:#fff;text-decoration:none;font-size:14px;font-weight:700;padding:12px 24px;border-radius:8px;margin:0 6px 8px;">Aprovar execução</a>
      <a href="${esc(options.approvalUrl)}&decisao=rejeitar" style="display:inline-block;background:#f3f4f6;color:#374151;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;margin:0 6px 8px;">Rejeitar</a>
    </p>
    <p style="margin:12px 0 0;font-size:12px;color:#6b7280;text-align:center;">
      Enquanto não houver resposta, a execução fica parada.
    </p>`
    : `
    <p style="margin:24px 0 0;font-size:14px;color:#374151;">
      <strong>Não é preciso responder:</strong> este chamado já está liberado para execução.
    </p>`;

  const inner = `
    ${header(cfg, needsApproval ? "Chamado analisado — precisamos do seu ok" : "Chamado analisado")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <p style="margin:0 0 6px;font-size:15px;">Olá <strong>${esc(t.requesterName)}</strong>,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">Analisamos o seu chamado. Segue o resumo:</p>
      <div style="display:inline-block;background:${cfg.brand.color}1a;color:${cfg.brand.color};font-weight:700;font-size:18px;padding:8px 16px;border-radius:10px;letter-spacing:.5px;">${esc(displayProtocol(t))}</div>
      ${situacao}

      <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:24px 0 6px;">O que você pediu</h2>
      ${detailsTable(t, cfg)}
      ${descriptionBlock(t, cfg.brand.color)}
      ${
        t.technicalAnalysis
          ? `<h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:22px 0 6px;">Nossa análise</h2>
             <div style="background:#f9fafb;border-left:3px solid ${cfg.brand.color};border-radius:6px;padding:12px 14px;color:#374151;font-size:14px;white-space:pre-wrap;">${esc(t.technicalAnalysis)}</div>`
          : ""
      }
      ${valores}
      ${exposicao}
      ${acoes}
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">${esc(cfg.brand.name)} · ${esc(cfg.brand.tagline)}</p>
    </div>`;
  return shell(inner);
}

/** Confirmação para o solicitante. */
export function renderRequesterEmail(t: Ticket, cfg: TicketFormConfig): string {
  const support = cfg.supportContact
    ? `<p style="margin:18px 0 0;font-size:13px;color:#6b7280;">Dúvidas? Responda este e-mail ou fale com <a href="mailto:${esc(cfg.supportContact)}" style="color:${cfg.brand.color};">${esc(cfg.supportContact)}</a>.</p>`
    : "";
  const inner = `
    ${header(cfg, "Chamado recebido")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <p style="margin:0 0 6px;font-size:15px;">Olá <strong>${esc(t.requesterName)}</strong>,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">Recebemos o seu chamado. Guarde o número abaixo para acompanhar:</p>
      <div style="display:inline-block;background:${cfg.brand.color}1a;color:${cfg.brand.color};font-weight:700;font-size:18px;padding:8px 16px;border-radius:10px;letter-spacing:.5px;">${esc(t.code)}</div>
      <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:24px 0 6px;">Resumo</h2>
      ${detailsTable(t, cfg)}
      ${descriptionBlock(t, cfg.brand.color)}
      <p style="margin:20px 0 0;color:#374151;font-size:14px;">Nossa equipe vai analisar e dar o próximo retorno. A prioridade que você sugeriu pode ser ajustada pela triagem.</p>
      ${support}
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">${esc(cfg.brand.name)} · ${esc(cfg.brand.tagline)}</p>
    </div>`;
  return shell(inner);
}

/**
 * Aviso de novo chamado para a equipe.
 *
 * `panelUrl` é o link INTERNO de triagem (protegido por login). Opcional de
 * propósito: sem `NEXT_PUBLIC_BASE_URL` a rota não tem como montar uma URL
 * absoluta confiável, e um link quebrado no e-mail é pior que nenhum.
 */
export function renderTeamEmail(
  t: Ticket,
  cfg: TicketFormConfig,
  panelUrl?: string | null,
): string {
  const cta = panelUrl
    ? `<p style="margin:22px 0 0;text-align:center;">
         <a href="${esc(panelUrl)}" style="display:inline-block;background:${cfg.brand.color};color:#fff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 20px;border-radius:8px;">Abrir a triagem no painel</a>
       </p>`
    : "";
  const inner = `
    ${header(cfg, "Novo chamado para triar")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <table role="presentation" width="100%"><tr>
        <td style="font-weight:700;font-size:18px;color:#111827;">${esc(t.code)}</td>
        <td style="text-align:right;font-size:12px;color:#6b7280;">Prioridade sugerida: <strong style="color:#111827;">${esc(PRIORITY_LABELS[t.priority])}</strong></td>
      </tr></table>
      ${t.subject ? `<p style="margin:6px 0 14px;font-size:15px;color:#111827;font-weight:600;">${esc(t.subject)}</p>` : ""}
      ${detailsTable(t, cfg)}
      ${descriptionBlock(t, cfg.brand.color)}
      ${cta}
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">Triagem no painel do ${esc(cfg.brand.name)} · LeadForge OS</p>
    </div>`;
  return shell(inner);
}
