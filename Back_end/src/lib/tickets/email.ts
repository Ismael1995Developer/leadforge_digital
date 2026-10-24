/**
 * E-mails do módulo de Tickets — HTML PURO branded por espaço (sem dependências
 * de runtime). Usado pela rota pública /api/chamados:
 *  - renderRequesterEmail: confirmação de abertura para quem abriu o chamado.
 *  - renderTeamEmail: aviso de novo chamado para a equipe triar.
 * A marca (logo/cor) vem da TicketFormConfig do espaço.
 */

import type { Ticket } from "@prisma/client";
import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import { PROJECT_COMPLEXITY_LABELS } from "@backend/lib/planejamentos/complexity-labels";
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

/**
 * Quando a OS foi aberta, no fuso de quem opera o painel. Data E hora: a
 * triagem tem prazo (SLA), e "hoje" sem horário não diz quanto dele já correu.
 */
function openedAtLabel(d: Date | null | undefined): string {
  if (!d) return "";
  return d.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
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
  const pr = PRIORITY_LABELS[t.priorityRequested ?? t.priority];
  return `Novo chamado ${displayProtocol(t)} (${pr}) — ${cfg.brand.name}`;
}

/** Cabeçalho com gradiente da marca + logo (ou badge de texto). */
function header(cfg: TicketFormConfig, eyebrow: string): string {
  const { brand } = cfg;
  const badge = brand.logoUrl
    ? `<img src="${esc(brand.logoUrl)}" alt="${esc(brand.name)}" height="40" style="display:block;max-height:40px;" />`
    : `<div style="display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:10px;background:rgba(255,255,255,.18);font-size:18px;font-weight:700;">${esc(brand.initial)}</div>`;
  const partner = brand.partnerLogoUrl
    ? `<td style="vertical-align:middle;text-align:right;padding-left:12px;">
         <div style="font-size:9px;text-transform:uppercase;letter-spacing:.8px;opacity:.75;margin-bottom:4px;">Em parceria com</div>
         <img src="${esc(brand.partnerLogoUrl)}" alt="Marca parceira" height="34" style="display:inline-block;max-height:34px;max-width:130px;background:#fff;border-radius:6px;padding:3px;" />
       </td>`
    : "";
  return `
    <div style="background:linear-gradient(135deg,${brand.color},${brand.colorTo});color:#fff;padding:22px 24px;border-radius:12px 12px 0 0;">
      <table role="presentation" width="100%"><tr>
        <td style="vertical-align:middle;width:48px;">${badge}</td>
        <td style="vertical-align:middle;padding-left:10px;">
          <div style="font-size:11px;text-transform:uppercase;letter-spacing:1px;opacity:.9;">${esc(eyebrow)}</div>
          <div style="font-size:18px;font-weight:700;">${esc(brand.name)}</div>
        </td>
        ${partner}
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

export function escalationSubject(t: Ticket, cfg: TicketFormConfig): string {
  return `[${cfg.brand.name}] Pedido de autorização encaminhado — chamado ${t.code}`;
}

export function decisionSubject(t: Ticket, cfg: TicketFormConfig): string {
  return `[${cfg.brand.name}] Chamado ${t.code}: resposta registrada`;
}

export interface DecisionEmailInput {
  decision: "APPROVED" | "REJECTED" | "DEFERRED";
  reason: string | null;
  /** Só em `DEFERRED`. */
  deferredUntil: Date | null;
}

/**
 * Avisa o SOLICITANTE do que o aprovador respondeu.
 *
 * O aprovador vê uma tela de confirmação, mas quem abriu o chamado — muitas
 * vezes outra pessoa — só descobriria pelo silêncio ou perguntando. Aqui a
 * resposta chega escrita, com o motivo quando há.
 *
 * Deliberadamente SEM previsão de atendimento nem posição na fila, como no
 * e-mail de triagem: nada no sistema decide isso nesta etapa, e prometer uma
 * data que ninguém registrou é pior do que não prometer.
 */
export function renderDecisionEmail(
  t: Ticket,
  cfg: TicketFormConfig,
  d: DecisionEmailInput,
): string {
  const quando = d.deferredUntil
    ? d.deferredUntil.toLocaleDateString("pt-BR", {
        timeZone: "America/Sao_Paulo",
      })
    : null;

  const titulo =
    d.decision === "APPROVED"
      ? "Execução aprovada"
      : d.decision === "REJECTED"
        ? "Execução recusada"
        : "Atendimento adiado";

  const texto =
    d.decision === "APPROVED"
      ? "A execução foi <strong>aprovada</strong>. Nossa equipe já está liberada para atender este chamado. O faturamento considera as horas efetivamente executadas."
      : d.decision === "REJECTED"
        ? "A execução foi <strong>recusada</strong>, então o atendimento não será iniciado. Se precisar reconsiderar, é só falar com a nossa equipe."
        : `O atendimento foi <strong>adiado até ${esc(quando ?? "uma data a definir")}</strong>. A partir dessa data o chamado fica liberado para execução.`;

  const motivo = d.reason
    ? `<h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:22px 0 6px;">Motivo informado</h2>
       <div style="background:#f9fafb;border-left:3px solid ${cfg.brand.color};border-radius:6px;padding:12px 14px;color:#374151;font-size:14px;white-space:pre-wrap;">${esc(d.reason)}</div>`
    : "";

  const inner = `
    ${header(cfg, titulo)}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <p style="margin:0 0 6px;font-size:15px;">Olá <strong>${esc(t.requesterName)}</strong>,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">Registramos a resposta sobre o seu chamado.</p>
      <div style="display:inline-block;background:${cfg.brand.color}1a;color:${cfg.brand.color};font-weight:700;font-size:18px;padding:8px 16px;border-radius:10px;letter-spacing:.5px;">${esc(displayProtocol(t))}</div>
      <p style="margin:18px 0 0;color:#374151;font-size:14px;">${texto}</p>
      ${motivo}
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">${esc(cfg.brand.name)} · ${esc(cfg.brand.tagline)}</p>
    </div>`;
  return shell(inner);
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
    /**
     * O pedido chegou a QUEM lê porque o aprovador anterior não respondeu no
     * prazo. Muda só o cabeçalho e acrescenta uma nota: o conteúdo a decidir
     * é exatamente o mesmo, e duplicar o template faria os dois divergirem.
     */
    escalated?: boolean;
    /**
     * Cópia INFORMATIVA ao solicitante: a autorização foi pedida a OUTRA
     * pessoa (o aprovador cadastrado), então aqui não há botões nem link.
     * Mas o chamado NÃO está liberado, e o texto precisa dizer isso — um "já
     * liberado" aqui faria o solicitante contar com um atendimento que ainda
     * ninguém autorizou.
     */
    pendingElsewhere?: boolean;
  } = {},
): string {
  const billable = t.billable === true;
  const needsApproval = Boolean(options.approvalUrl);
  // Parado esperando aval — seja com o link neste e-mail ou com outra pessoa.
  const awaiting = needsApproval || options.pendingElsewhere === true;

  // O que a triagem concluiu, em texto. Deliberadamente SEM posição na fila
  // e SEM data de atendimento: nada no sistema decide essas duas coisas
  // nesta etapa, e escrevê-las aqui seria inventar uma promessa que ninguém
  // registrou nem pode cumprir.
  const situacao = `
    <h2 style="font-size:13px;text-transform:uppercase;letter-spacing:.4px;color:#9ca3af;margin:22px 0 6px;">Situação</h2>
    <table role="presentation" width="100%" style="border-collapse:collapse;">
      ${row("Número da OS", displayProtocol(t))}
      ${row(
        "Situação",
        needsApproval
          ? "Analisado — aguardando sua autorização"
          : options.pendingElsewhere
            ? "Analisado — aguardando autorização do responsável pela aprovação"
            : "Analisado e liberado para execução",
      )}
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
      <a href="${esc(options.approvalUrl)}&decisao=adiar" style="display:inline-block;background:#f3f4f6;color:#374151;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;margin:0 6px 8px;">Adiar</a>
    </p>
    <p style="margin:12px 0 0;font-size:12px;color:#6b7280;text-align:center;">
      Enquanto não houver resposta, a execução fica parada.
    </p>`
    : options.pendingElsewhere
      ? `
    <p style="margin:24px 0 0;font-size:14px;color:#374151;">
      <strong>Não é preciso responder.</strong> Enviamos o pedido de autorização ao responsável pela aprovação e avisaremos você assim que ele responder. Enquanto isso, a execução fica parada.
    </p>`
      : `
    <p style="margin:24px 0 0;font-size:14px;color:#374151;">
      <strong>Não é preciso responder:</strong> este chamado já está liberado para execução.
    </p>`;

  const inner = `
    ${header(cfg, options.escalated ? "Pedido encaminhado — precisamos do seu ok" : needsApproval ? "Chamado analisado — precisamos do seu ok" : awaiting ? "Chamado analisado — aguardando autorização" : "Chamado analisado")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      ${
        options.escalated
          ? `<p style="margin:0 0 6px;font-size:15px;">Olá,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">Este pedido de autorização foi <strong>encaminhado a você</strong> porque o aprovador anterior não respondeu dentro do prazo. Solicitante: <strong>${esc(t.requesterName)}</strong>. Segue o resumo:</p>`
          : `<p style="margin:0 0 6px;font-size:15px;">Olá <strong>${esc(t.requesterName)}</strong>,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">Analisamos o seu chamado. Segue o resumo:</p>`
      }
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
  const content = `
      <table role="presentation" width="100%"><tr>
        <td style="font-weight:700;font-size:18px;color:#111827;">${esc(displayProtocol(t))}</td>
        <td style="text-align:right;font-size:12px;color:#6b7280;">Prioridade informada: <strong style="color:#111827;">${esc(PRIORITY_LABELS[t.priorityRequested ?? t.priority])}</strong></td>
      </tr></table>
      ${t.subject ? `<p style="margin:6px 0 14px;font-size:15px;color:#111827;font-weight:600;">${esc(t.subject)}</p>` : ""}
      <table role="presentation" width="100%" style="border-collapse:collapse;">
        ${row("Número da OS", displayProtocol(t))}
        ${row("Aberto em", openedAtLabel(t.createdAt))}
      </table>
      ${detailsTable(t, cfg)}
      ${descriptionBlock(t, cfg.brand.color)}
      ${cta}`;
  return wrapTicketOpenedEmailFragment(cfg, content);
}

/**
 * Layout/base institucional de `ticket.opened` (header + shell + rodapé).
 * Usado pelo CODE_RENDERER e pelo override STRING_TEMPLATE (Etapa 9A):
 * o admin edita só o fragmento de conteúdo; branding fica no código.
 *
 * `contentHtml` deve ser HTML já sanitizado (sem documento completo).
 */
export function wrapTicketOpenedEmailFragment(
  cfg: TicketFormConfig,
  contentHtml: string,
): string {
  const inner = `
    ${header(cfg, "Novo chamado para triar")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      ${contentHtml}
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">Triagem no painel do ${esc(cfg.brand.name)} · LeadForge OS</p>
    </div>`;
  return shell(inner);
}

// ---------------------------------------------------------------------------
// Fila e SLA — avisos ao solicitante (2C, etapa 7, seção 3.7, D14 opção A)
// ---------------------------------------------------------------------------

export function queueEnteredSubject(t: Ticket, cfg: TicketFormConfig): string {
  return `[${cfg.brand.name}] Chamado ${t.code}: na fila de atendimento`;
}

export interface QueueEnteredEmailInput {
  /** 1-indexado — a mesma posição de `listTicketQueue`. */
  position: number;
  /** Só a DATA (seção 3.3: "para o solicitante, só a data... sem hora"). */
  predictedStartAt: Date;
}

/**
 * Ao solicitante, quando o chamado entra na fila (D14, opção A).
 *
 * Só posição e previsão — nunca valor, nota interna nem token (seção 3.7).
 * A previsão SEMPRE carrega o aviso de que pode mudar: é simulação, não
 * promessa (seção 3.3) — bem diferente do prazo de início (`slaStartDueAt`),
 * que este e-mail nem menciona (esse é o assunto do e-mail de troca de
 * classe, abaixo, quando existe).
 */
export function renderQueueEnteredEmail(
  t: Ticket,
  cfg: TicketFormConfig,
  info: QueueEnteredEmailInput,
): string {
  const dataPrevista = info.predictedStartAt.toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
  const assunto = t.subject
    ? `<p style="margin:0 0 16px;color:#374151;font-size:14px;">Assunto: <strong>${esc(t.subject)}</strong></p>`
    : "";

  const inner = `
    ${header(cfg, "Chamado na fila")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <p style="margin:0 0 6px;font-size:15px;">Olá <strong>${esc(t.requesterName)}</strong>,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">Seu chamado entrou na fila de atendimento.</p>
      <div style="display:inline-block;background:${cfg.brand.color}1a;color:${cfg.brand.color};font-weight:700;font-size:18px;padding:8px 16px;border-radius:10px;letter-spacing:.5px;">${esc(displayProtocol(t))}</div>
      ${assunto}
      <table role="presentation" width="100%" style="border-collapse:collapse;margin-top:14px;">
        ${row("Posição na fila", `${info.position}º`)}
        ${row("Previsão de início", `a partir de ${dataPrevista}`)}
      </table>
      <p style="margin:16px 0 0;font-size:12px;color:#9ca3af;">Previsão estimada pela fila atual; pode mudar com novas prioridades. Não é um prazo garantido.</p>
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">${esc(cfg.brand.name)} · ${esc(cfg.brand.tagline)}</p>
    </div>`;
  return shell(inner);
}

export function executionStartedSubject(
  t: Ticket,
  cfg: TicketFormConfig,
): string {
  return `[${cfg.brand.name}] Chamado ${t.code}: atendimento iniciado`;
}

/**
 * Ao solicitante, quando `Task.startedAt` é preenchido (2C, etapa 8, seção
 * 3.7) — detectado só pela varredura, nunca por uma rota síncrona (nenhuma
 * das rotas de triagem/decisão/vínculo cria a Task).
 *
 * Sem posição nem previsão (isso é `QUEUE_ENTERED`, que já saiu antes) e sem
 * prazo (o atendimento já começou — comparar contra `slaStartDueAt` aqui só
 * confundiria quem está lendo). Só a confirmação de que começou.
 */
export function renderExecutionStartedEmail(
  t: Ticket,
  cfg: TicketFormConfig,
): string {
  const assunto = t.subject
    ? `<p style="margin:0 0 16px;color:#374151;font-size:14px;">Assunto: <strong>${esc(t.subject)}</strong></p>`
    : "";

  const inner = `
    ${header(cfg, "Atendimento iniciado")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <p style="margin:0 0 6px;font-size:15px;">Olá <strong>${esc(t.requesterName)}</strong>,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">O atendimento do seu chamado começou.</p>
      <div style="display:inline-block;background:${cfg.brand.color}1a;color:${cfg.brand.color};font-weight:700;font-size:18px;padding:8px 16px;border-radius:10px;letter-spacing:.5px;">${esc(displayProtocol(t))}</div>
      ${assunto}
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">${esc(cfg.brand.name)} · ${esc(cfg.brand.tagline)}</p>
    </div>`;
  return shell(inner);
}

export function priorityChangedSubject(
  t: Ticket,
  cfg: TicketFormConfig,
): string {
  return `[${cfg.brand.name}] Chamado ${t.code}: prioridade atualizada`;
}

export interface PriorityChangedEmailInput {
  slaClass: "STANDARD" | "URGENT";
  /** `null` quando o novo prazo não pôde ser calculado (calendário
   *  indisponível) — o e-mail NUNCA inventa uma data nesse caso. */
  slaStartDueAt: Date | null;
}

/**
 * Ao solicitante, quando a classe do atendimento muda (urgente ↔ padrão),
 * depois de uma reclassificação de prioridade por um admin (D9, seção 3.7).
 *
 * Nunca leva o MOTIVO da reclassificação (é justificativa interna do admin,
 * mesma regra de `internalNotes`) nem o de/para técnico — só o que muda para
 * quem está esperando: a classe e, quando existe, o novo prazo. Sem o aviso
 * de "previsão pode mudar": `slaStartDueAt` é o prazo CONGELADO (seção 3.4),
 * não a simulação de posição — os dois avisos não se confundem.
 */
export function renderPriorityChangedEmail(
  t: Ticket,
  cfg: TicketFormConfig,
  info: PriorityChangedEmailInput,
): string {
  const classeLabel = info.slaClass === "URGENT" ? "urgente" : "padrão";
  const prazo = info.slaStartDueAt
    ? `a partir de ${info.slaStartDueAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`
    : "em processamento";

  const inner = `
    ${header(cfg, "Prioridade atualizada")}
    <div style="background:#fff;padding:24px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
      <p style="margin:0 0 6px;font-size:15px;">Olá <strong>${esc(t.requesterName)}</strong>,</p>
      <p style="margin:0 0 16px;color:#374151;font-size:14px;">A prioridade do seu chamado foi atualizada.</p>
      <div style="display:inline-block;background:${cfg.brand.color}1a;color:${cfg.brand.color};font-weight:700;font-size:18px;padding:8px 16px;border-radius:10px;letter-spacing:.5px;">${esc(displayProtocol(t))}</div>
      <table role="presentation" width="100%" style="border-collapse:collapse;margin-top:14px;">
        ${row("Nova classe", classeLabel)}
        ${row("Novo prazo de início", prazo)}
      </table>
      <p style="margin:24px 0 0;font-size:11px;color:#9ca3af;text-align:center;">${esc(cfg.brand.name)} · ${esc(cfg.brand.tagline)}</p>
    </div>`;
  return shell(inner);
}
