/**
 * Tabelas de exportação (CSV/XLSX) do relatório de Help Desk — PURAS.
 *
 * Todo texto digitado por gente (assunto, motivo de contestação, comentário,
 * nome de cliente) passa por `safeCell`, que neutraliza `= + - @` no início:
 * planilha aberta no Excel não executa fórmula. Números saem como número.
 * Custo e margem só entram quando a seção veio com `canSeeCost`.
 */

import { safeCell } from "@backend/lib/acessos/export";
import {
  hoursOf,
  reaisOf,
  type Cell,
  type Table,
} from "@backend/lib/faturamento-horas/export";
import {
  BILLING_KIND_LABEL,
  EXCLUSION_LABEL,
} from "@backend/lib/faturamento-horas/labels";
import type {
  HelpdeskFinanceCards,
  HelpdeskSectionData,
} from "./helpdesk-report";
import type { ReopenSlaOutcome, SlaSummary } from "./helpdesk-metrics";

const OUTCOME_LABEL: Record<ReopenSlaOutcome, string> = {
  MET: "No prazo",
  BREACHED: "Fora do prazo",
  RUNNING: "Em andamento no prazo",
  OVERDUE: "Vencido sem resposta",
  NO_SLA: "Sem prazo registrado",
  CLOSED_BY_MANAGER: "Encerrado pelo gestor",
};

const MANAGER_DECISION_LABEL: Record<string, string> = {
  CONFIRM_REOPEN: "Reabertura confirmada",
  CLOSE: "Encerrado pelo gestor",
};

const t = (v: string | null | undefined) => safeCell(v ?? "");
const opt = (v: number | null | undefined): Cell =>
  v == null ? "Não disponível" : v;

/** "Fora da cobrança" e uma linha por motivo — o mesmo card da tela. */
function excludedRows(c: HelpdeskFinanceCards): Table {
  return [
    ["Horas fora da cobrança", hoursOf(c.excludedSeconds)],
    ...c.excluded.map((e): Cell[] => [
      `  ${EXCLUSION_LABEL[e.reason] ?? e.reason}`,
      hoursOf(e.seconds),
    ]),
  ];
}

function slaRows(label: string, s: SlaSummary): Table {
  return [
    [
      label,
      "No prazo",
      "Fora do prazo",
      "Vencidos em aberto",
      "Em andamento",
      "Sem prazo",
      "% no prazo",
    ],
    ["", s.met, s.breached, s.overdue, s.running, s.noSla, opt(s.metPercent)],
  ];
}

export function helpdeskTable(
  section: HelpdeskSectionData,
  opts: { canSeeCost: boolean },
): Table {
  switch (section.secao) {
    case "geral": {
      const d = section.data;
      const rows: Table = [
        ["Indicador", "Valor"],
        ["Abertos no período", d.tickets.created],
        ["Abertos (situação atual)", d.tickets.open],
        ["Em andamento", d.tickets.inProgress],
        ["Aguardando confirmação", d.tickets.resolved],
        ["Fechados", d.tickets.closed],
        ["Cancelados", d.tickets.cancelled],
        ["Fora do SLA de início", d.outsideSla],
        ["Horas trabalhadas (pessoas)", hoursOf(d.humanSeconds)],
        ["Avaliações recebidas", d.ratings.count],
        ["Avaliação média", opt(d.ratings.average)],
      ];
      if (d.finance) {
        rows.push(["Horas faturáveis", hoursOf(d.finance.billableSeconds)]);
        rows.push([
          "Horas não faturáveis",
          hoursOf(d.finance.nonBillableSeconds),
        ]);
        rows.push(...excludedRows(d.finance));
        rows.push([
          "Sem fechamento (R$)",
          reaisOf(d.finance.toBillAmountCents),
        ]);
        rows.push(["A faturar (R$)", reaisOf(d.finance.finalizedAmountCents)]);
        rows.push(["Faturado (R$)", reaisOf(d.finance.billedAmountCents)]);
        if (opts.canSeeCost) {
          rows.push([
            "Custo (R$)",
            d.finance.laborCostCents == null
              ? "Não disponível"
              : reaisOf(d.finance.laborCostCents),
          ]);
          rows.push([
            "Margem (R$)",
            d.finance.marginCents == null
              ? "Não disponível"
              : reaisOf(d.finance.marginCents),
          ]);
        }
      }
      return rows;
    }
    case "sla": {
      const d = section.data;
      return [
        [
          "SLA de triagem",
          "No prazo",
          "Fora do prazo",
          "Vencidos agora",
          "% no prazo",
        ],
        [
          "",
          d.triage.withinSla,
          d.triage.outsideSla,
          d.triage.overdueNow,
          opt(d.triage.withinPercent),
        ],
        [],
        ...slaRows("SLA de início (original)", d.start),
        [],
        ...slaRows("SLA da reabertura (novo parecer)", d.reopen),
        [],
        [
          "Tempo útil até o parecer",
          "Medidos",
          "Sem parecer",
          "Média (h úteis)",
          "Mediana (h úteis)",
        ],
        [
          "",
          d.timeToReport.measured,
          d.timeToReport.withoutReport,
          d.timeToReport.averageBusinessMinutes == null
            ? "Não disponível"
            : hoursOf(d.timeToReport.averageBusinessMinutes * 60),
          d.timeToReport.medianBusinessMinutes == null
            ? "Não disponível"
            : hoursOf(d.timeToReport.medianBusinessMinutes * 60),
        ],
        [],
        ["Chamado", "Assunto", "SLA", "Prazo", "Realizado em", "Situação"],
        ...d.breaches.map((b) => [
          t(b.protocol),
          t(b.subject),
          b.kind === "START" ? "Início" : "Reabertura",
          b.dueAt,
          b.actualAt ?? "",
          OUTCOME_LABEL[b.outcome],
        ]),
      ];
    }
    case "financeiro": {
      const d = section.data;
      const header: Cell[] = ["Indicador", "Valor"];
      const rows: Table = [
        header,
        ["Horas faturáveis", hoursOf(d.cards.billableSeconds)],
        ["Horas não faturáveis", hoursOf(d.cards.nonBillableSeconds)],
        ...excludedRows(d.cards),
        ["Sem fechamento (R$)", reaisOf(d.cards.toBillAmountCents)],
        ["A faturar (R$)", reaisOf(d.cards.finalizedAmountCents)],
        ["Faturado (R$)", reaisOf(d.cards.billedAmountCents)],
      ];
      if (opts.canSeeCost && d.canSeeCost) {
        rows.push([
          "Custo (R$)",
          d.cards.laborCostCents == null
            ? "Não disponível"
            : reaisOf(d.cards.laborCostCents),
        ]);
        rows.push([
          "Margem (R$)",
          d.cards.marginCents == null
            ? "Não disponível"
            : reaisOf(d.cards.marginCents),
        ]);
      }
      rows.push([]);
      rows.push([
        "Chamado",
        "Cliente",
        "Faturamento",
        "Realizado (h)",
        "Faturável (h)",
        "Taxa/hora (R$)",
        "Valor (R$)",
      ]);
      for (const r of d.tickets) {
        rows.push([
          t(r.label),
          t(r.clientName),
          BILLING_KIND_LABEL[r.billingKind] ?? r.billingKind,
          hoursOf(r.actualSeconds),
          hoursOf(r.billableSeconds),
          r.hourlyRateCents == null ? "" : reaisOf(r.hourlyRateCents),
          reaisOf(r.amountCents),
        ]);
      }
      return rows;
    }
    case "encerramentos": {
      const s = section.data.summary;
      return [
        ["Indicador", "Valor"],
        ["Confirmados pelo solicitante", s.accepted],
        ["Encerrados sem resposta (não é aceite)", s.noResponse],
        ["Encerrados pelo gestor", s.managerClosed],
        ["Contestações", s.contested],
        ["Reaberturas confirmadas pelo gestor", s.managerConfirmedReopen],
        ["% de contestação (entre quem respondeu)", opt(s.contestPercent)],
        [],
        [
          "Chamado",
          "Assunto",
          "Ciclo",
          "Contestado em",
          "Motivo",
          "Decisão do gestor",
        ],
        ...section.data.contestations.map((c) => [
          t(c.protocol),
          t(c.subject),
          c.cycle,
          c.respondedAt,
          t(c.reason),
          c.managerDecision
            ? (MANAGER_DECISION_LABEL[c.managerDecision] ?? c.managerDecision)
            : "Pendente",
        ]),
      ];
    }
    case "avaliacoes": {
      const d = section.data;
      return [
        ["Indicador", "Valor"],
        ["Avaliações recebidas", d.summary.count],
        ["Média", opt(d.summary.average)],
        ["Encerrados sem avaliação", d.withoutRating],
        ...([1, 2, 3, 4, 5] as const).map((n) => [
          `Nota ${n}`,
          d.summary.distribution[n],
        ]),
        [],
        ["Chamado", "Nota", "Comentário", "Data"],
        ...d.comments.map((c) => [t(c.protocol), c.rating, t(c.comment), c.at]),
      ];
    }
    case "clientes": {
      const withFinance = section.data.rows.some(
        (r) => r.toBillAmountCents !== undefined,
      );
      const header: Cell[] = [
        "Cliente",
        "Abertos no período",
        "Em aberto",
        "Fechados",
        "Fora do SLA",
        "Horas (pessoas)",
        "Avaliações",
        "Média",
      ];
      if (withFinance)
        header.push("Sem fechamento (R$)", "A faturar (R$)", "Faturado (R$)");
      return [
        header,
        ...section.data.rows.map((r) => {
          const row: Cell[] = [
            t(r.name),
            r.created,
            r.open,
            r.closed,
            r.outsideSla,
            hoursOf(r.humanSeconds),
            r.ratingCount,
            opt(r.ratingAverage),
          ];
          if (withFinance)
            row.push(
              reaisOf(r.toBillAmountCents),
              reaisOf(r.finalizedAmountCents),
              reaisOf(r.billedAmountCents),
            );
          return row;
        }),
      ];
    }
    case "responsaveis":
      return [
        [
          "Responsável",
          "Chamados atribuídos",
          "Em aberto",
          "Fechados",
          "Tarefas concluídas",
          "Horas (pessoas)",
        ],
        ...section.data.rows.map((r) => [
          t(r.name),
          r.assigned,
          r.open,
          r.closed,
          r.tasksCompleted,
          hoursOf(r.humanSeconds),
        ]),
      ];
  }
}
