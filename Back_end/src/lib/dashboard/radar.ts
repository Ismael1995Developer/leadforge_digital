/**
 * Radar Diário + Lembretes Inteligentes (LeadForge OS — Fase 5).
 *
 * Vai além de "data de vencimento": deriva alertas de CONTEXTO a partir do
 * CRM e do Financeiro — proposta enviada parada, lead sem contato há dias,
 * próxima ação do funil vencida, recebimento/pagamento a vencer ou atrasado.
 *
 * Alimenta o Meu Dia (a home do painel). Só roda nos espaços que têm os
 * módulos correspondentes (marketing tem CRM + Financeiro; solar/myfamily não).
 */

import { prisma } from "@backend/lib/prisma";
import { TERMINAL_STAGES, DEAL_STAGE_LABELS } from "@backend/lib/crm/types";
import { startOfDay as startOfToday } from "@backend/lib/shared/dates";
import { excludeSensitiveWhere } from "@backend/lib/financeiro/sensitive";

// O tenant desce de quem chamou (`getMeuDia` já o resolve) — era uma
// constante "leadforge" aqui, que num segundo inquilino mostraria o caixa
// do primeiro no Dashboard.

/**
 * Dias (a partir do último update) para considerar um negócio "parado" —
 * exportados porque `lib/crm/idle-sweep.ts` (CRM Fase 6) reaproveita os
 * mesmos limiares pra disparar a automação "deal-idle" (n8n), evitando dois
 * critérios divergentes de "parado" entre o Radar e a varredura.
 */
export const STALE_HOT_DAYS = 3; // proposta/negociação sem resposta
export const IDLE_LEAD_DAYS = 7; // lead novo/contato/diagnóstico sem mexer
/** Janela (em dias) para alertar faturas "a vencer". */
const DUE_SOON_DAYS = 3;

export type RadarSeverity = "info" | "warning" | "danger";

export type RadarKind =
  | "deal_action" // próxima ação do CRM vencendo/atrasada
  | "proposal_stale" // proposta/negociação parada sem resposta
  | "lead_idle" // lead sem contato há dias
  | "followup_overdue" // atividade de follow-up (Task) atrasada
  | "invoice_due" // recebimento/pagamento a vencer
  | "invoice_overdue"; // fatura vencida

export interface RadarReminder {
  id: string;
  kind: RadarKind;
  /** Título do registro (negócio ou fatura), com cliente quando houver. */
  title: string;
  /** Frase do lembrete ("Proposta há 4 dias sem resposta"). */
  detail: string;
  /** Data relevante (ISO) — vencimento/ação; null para heurísticas. */
  date: string | null;
  /** Para onde o clique leva. */
  href: string;
  severity: RadarSeverity;
}

export interface RadarResult {
  reminders: RadarReminder[];
  counts: { total: number; danger: number };
}

function addDays(base: Date, n: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

function daysSince(date: Date, now: Date): number {
  return Math.floor((now.getTime() - date.getTime()) / 86_400_000);
}

/** `d` é sempre meia-noite UTC de uma data-only; formatar em UTC evita exibir o dia anterior quando o servidor roda em fuso atrás de UTC. */
function fmtDay(d: Date): string {
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

function fmtMoney(value: number): string {
  return `R$ ${value.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const SEVERITY_RANK: Record<RadarSeverity, number> = {
  danger: 0,
  warning: 1,
  info: 2,
};

async function crmReminders(
  spaceId: string,
  tenantId: string,
): Promise<RadarReminder[]> {
  const now = new Date();
  const today = startOfToday();
  const tomorrow = addDays(today, 1);

  const deals = await prisma.deal.findMany({
    where: {
      tenantId,
      space: spaceId,
      deletedAt: null,
      stage: { notIn: TERMINAL_STAGES },
    },
    select: {
      id: true,
      title: true,
      stage: true,
      nextAction: true,
      nextActionAt: true,
      updatedAt: true,
      client: { select: { companyName: true } },
    },
  });

  const out: RadarReminder[] = [];
  for (const d of deals) {
    const who = d.client?.companyName ? ` · ${d.client.companyName}` : "";

    // 1) Ação explícita vencendo/atrasada tem prioridade sobre heurística.
    if (d.nextActionAt && d.nextActionAt < tomorrow) {
      const overdue = d.nextActionAt < today;
      out.push({
        id: `deal-action-${d.id}`,
        kind: "deal_action",
        title: `${d.title}${who}`,
        detail: `${d.nextAction || "Próxima ação"} — ${overdue ? "atrasada" : "hoje"}`,
        date: d.nextActionAt.toISOString(),
        href: "/dashboard/crm",
        severity: overdue ? "danger" : "warning",
      });
      continue;
    }

    // 2) Sem ação marcada → lembretes de contexto (o sistema te cutuca).
    if (!d.nextActionAt) {
      const idle = daysSince(d.updatedAt, now);
      if (
        (d.stage === "PROPOSAL_SENT" || d.stage === "NEGOTIATION") &&
        idle >= STALE_HOT_DAYS
      ) {
        out.push({
          id: `deal-stale-${d.id}`,
          kind: "proposal_stale",
          title: `${d.title}${who}`,
          detail: `${DEAL_STAGE_LABELS[d.stage]} há ${idle} dias sem resposta`,
          date: null,
          href: "/dashboard/crm",
          severity: idle >= 7 ? "danger" : "warning",
        });
      } else if (
        (d.stage === "NEW_LEAD" ||
          d.stage === "CONTACTED" ||
          d.stage === "DIAGNOSIS") &&
        idle >= IDLE_LEAD_DAYS
      ) {
        out.push({
          id: `deal-idle-${d.id}`,
          kind: "lead_idle",
          title: `${d.title}${who}`,
          detail: `Lead há ${idle} dias sem contato`,
          date: null,
          href: "/dashboard/crm",
          severity: "warning",
        });
      }
    }
  }
  return out;
}

/**
 * Atividades de follow-up (Task type=FOLLOW_UP) atrasadas e vinculadas a um
 * negócio (CRM Fase 4, §10) — complementa `crmReminders`: aquele só enxerga
 * `Deal.nextActionAt`, este pega follow-up agendado direto na aba "Tarefas"
 * do negócio sem passar por lá, pra nenhum negócio ficar "esquecido" mesmo
 * que a próxima ação do Deal não tenha sido atualizada.
 */
async function followUpReminders(
  spaceId: string,
  tenantId: string,
): Promise<RadarReminder[]> {
  const now = new Date();
  const today = startOfToday();

  const tasks = await prisma.task.findMany({
    where: {
      tenantId,
      space: spaceId,
      deletedAt: null,
      type: "FOLLOW_UP",
      dealId: { not: null },
      status: { notIn: ["DONE", "CANCELLED", "SOLAR_DONE"] },
      dueDate: { lt: today },
    },
    select: {
      id: true,
      title: true,
      dueDate: true,
      client: { select: { companyName: true } },
    },
  });

  return tasks.map((t) => {
    const idle = t.dueDate ? daysSince(t.dueDate, now) : 0;
    const who = t.client?.companyName ? ` · ${t.client.companyName}` : "";
    return {
      id: `followup-${t.id}`,
      kind: "followup_overdue" as const,
      title: `${t.title}${who}`,
      detail: `Follow-up atrasado há ${idle} dia${idle === 1 ? "" : "s"}`,
      date: t.dueDate ? t.dueDate.toISOString() : null,
      href: "/dashboard/crm",
      severity: (idle >= 3 ? "danger" : "warning") as RadarSeverity,
    };
  });
}

/**
 * Lembretes de vencimento do Financeiro.
 *
 * O radar mostra descrição e valor de cada lançamento a vencer. A folha de
 * pagamento é PAYABLE, recorrente e pendente — ou seja, casava com o filtro e
 * aparecia aqui com o nome da pessoa e o salário, para qualquer um que
 * abrisse o Dashboard. Era a mesma exposição que o hotfix fechou na tela do
 * Financeiro, por outra porta.
 */
async function financeReminders(
  spaceId: string,
  tenantId: string,
  canSeeSensitive: boolean,
): Promise<RadarReminder[]> {
  const now = new Date();
  const today = startOfToday();
  const tomorrow = addDays(today, 1);
  const limit = addDays(today, DUE_SOON_DAYS + 1); // inclui hoje..hoje+3

  const invoices = await prisma.invoice.findMany({
    where: {
      tenantId,
      space: spaceId,
      deletedAt: null,
      status: "PENDING",
      dueDate: { lt: limit },
      ...(canSeeSensitive ? {} : excludeSensitiveWhere()),
    },
    select: {
      id: true,
      type: true,
      description: true,
      amount: true,
      dueDate: true,
      client: { select: { companyName: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  const out: RadarReminder[] = [];
  for (const inv of invoices) {
    const who = inv.client?.companyName ? ` · ${inv.client.companyName}` : "";
    const tag = inv.type === "RECEIVABLE" ? "A receber" : "A pagar";
    const valor = fmtMoney(Number(inv.amount));

    if (inv.dueDate < today) {
      const d = daysSince(inv.dueDate, now);
      out.push({
        id: `inv-over-${inv.id}`,
        kind: "invoice_overdue",
        title: `${inv.description}${who}`,
        detail: `${tag} ${valor} — atrasada há ${d} dia${d === 1 ? "" : "s"}`,
        date: inv.dueDate.toISOString(),
        href: "/dashboard/financeiro",
        severity: "danger",
      });
    } else {
      const isToday = inv.dueDate < tomorrow;
      out.push({
        id: `inv-due-${inv.id}`,
        kind: "invoice_due",
        title: `${inv.description}${who}`,
        detail: `${tag} ${valor} vence ${isToday ? "hoje" : `em ${fmtDay(inv.dueDate)}`}`,
        date: inv.dueDate.toISOString(),
        href: "/dashboard/financeiro",
        severity: isToday ? "warning" : "info",
      });
    }
  }
  return out;
}

/**
 * Monta o radar do espaço ativo. `opts` liga cada fonte conforme os módulos
 * disponíveis no espaço (ex.: marketing = crm + finance).
 */
export async function getRadar(
  spaceId: string,
  opts: {
    crm: boolean;
    finance: boolean;
    sensitive: boolean;
    /** Tenant já resolvido por quem chamou. */
    tenantId: string;
  },
): Promise<RadarResult> {
  const groups = await Promise.all([
    opts.crm ? crmReminders(spaceId, opts.tenantId) : Promise.resolve([]),
    opts.crm ? followUpReminders(spaceId, opts.tenantId) : Promise.resolve([]),
    opts.finance
      ? financeReminders(spaceId, opts.tenantId, opts.sensitive)
      : Promise.resolve([]),
  ]);
  const reminders = groups.flat();

  reminders.sort((a, b) => {
    if (SEVERITY_RANK[a.severity] !== SEVERITY_RANK[b.severity])
      return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (a.date && b.date) return a.date.localeCompare(b.date);
    if (a.date) return -1;
    if (b.date) return 1;
    return 0;
  });

  const danger = reminders.filter((r) => r.severity === "danger").length;
  return {
    reminders: reminders.slice(0, 15),
    counts: { total: reminders.length, danger },
  };
}
