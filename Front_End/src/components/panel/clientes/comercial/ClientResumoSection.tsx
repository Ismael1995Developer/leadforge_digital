"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import type { ClientOverviewDTO } from "@backend/lib/clientes/comercial.types";
import { DEAL_STAGE_LABELS } from "@backend/lib/crm/types";
import { PROPOSAL_STATUS_LABELS } from "@backend/lib/propostas/types";
import { CONTRACT_STATUS_LABELS } from "@backend/lib/contratos/types";
import { RECURRENCE_LABELS } from "@backend/lib/comercial/types";
import { TASK_STATUS_LABELS } from "@backend/lib/tarefas/types";
import { MEETING_STATUS_LABELS } from "@backend/lib/reunioes/types";
import { brl, fmtDate } from "@backend/lib/financeiro/format";
import { useComercialSection } from "./useComercialSection";

const CARD_CLS = "rounded-xl border border-white/10 bg-white/5 p-6";
const TITLE_CLS = "mb-3 text-sm font-semibold text-white";
const EMPTY_CLS = "text-sm text-navy-100/40";

const DEAL_KIND_LABELS = {
  OPEN: "Em andamento",
  WON: "Ganho",
  LOST: "Perdido (histórico)",
};

/** Só pra TIMESTAMPS reais (billingBlockedAt/signedAt) — nunca pra campos
 *  date-only (dueDate/validUntil), que usam `fmtDate` (UTC) abaixo
 *  (correção pós-#296, item 3). */
function dateLabel(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR");
}

export function ClientResumoSection({ clientId }: { clientId: string }) {
  const { data, loading, error } = useComercialSection<{
    overview: ClientOverviewDTO;
  }>(clientId, "overview");

  if (loading && !data) {
    return <p className="text-sm text-navy-100/40">Carregando resumo...</p>;
  }
  if (error) {
    return <p className="text-sm text-red-400">{error}</p>;
  }
  if (!data) return null;
  const { overview } = data;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {overview.client.billingBlocked && (
        <div className="lg:col-span-2 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
          <Lock className="h-4 w-4 shrink-0" />
          Cliente bloqueado por inadimplência
          {overview.client.billingBlockedAt
            ? ` desde ${dateLabel(overview.client.billingBlockedAt)}`
            : ""}
          .
        </div>
      )}

      {/* Negócio atual */}
      <div className={CARD_CLS}>
        <h3 className={TITLE_CLS}>Negócio atual</h3>
        {overview.deal.current ? (
          <div className="space-y-1.5 text-sm">
            <p className="font-medium text-white">
              {overview.deal.current.title}
            </p>
            <p className="text-navy-100/60">
              {overview.deal.kind ? DEAL_KIND_LABELS[overview.deal.kind] : ""} ·{" "}
              {overview.deal.current.stageName ??
                DEAL_STAGE_LABELS[overview.deal.current.stage]}
              {overview.deal.current.pipelineName
                ? ` (${overview.deal.current.pipelineName})`
                : ""}
            </p>
            {overview.deal.current.assigneeName && (
              <p className="text-navy-100/60">
                Responsável: {overview.deal.current.assigneeName}
              </p>
            )}
            {overview.deal.current.commercialValue !== null && (
              <p className="text-navy-100/60">
                Valor: {brl.format(overview.deal.current.commercialValue)}
              </p>
            )}
          </div>
        ) : (
          <p className={EMPTY_CLS}>Nenhum negócio vinculado.</p>
        )}
      </div>

      {/* Proposta atual */}
      <div className={CARD_CLS}>
        <h3 className={TITLE_CLS}>Proposta atual</h3>
        {overview.proposal.ambiguous ? (
          <p className="text-sm text-amber-300">
            Proposta requer revisão manual (mais de uma candidata sem vencedora
            clara).
          </p>
        ) : overview.proposal.current ? (
          <div className="space-y-1.5 text-sm">
            <p className="font-medium text-white">
              {PROPOSAL_STATUS_LABELS[overview.proposal.current.status]}
            </p>
            <p className="text-navy-100/60">
              {brl.format(overview.proposal.current.total)}
            </p>
            {overview.proposal.current.validUntil && (
              <p className="text-navy-100/60">
                Válida até {fmtDate(overview.proposal.current.validUntil)}
              </p>
            )}
          </div>
        ) : (
          <p className={EMPTY_CLS}>Nenhuma proposta atual.</p>
        )}
      </div>

      {/* Contrato */}
      <div className={CARD_CLS}>
        <h3 className={TITLE_CLS}>Contrato</h3>
        {overview.contract.current ? (
          <div className="space-y-1.5 text-sm">
            <p className="font-medium text-white">
              {CONTRACT_STATUS_LABELS[overview.contract.current.status]}
            </p>
            <p className="text-navy-100/60">
              {brl.format(overview.contract.current.totalValue)} ·{" "}
              {RECURRENCE_LABELS[overview.contract.current.duration]}
            </p>
            {overview.contract.current.signedAt && (
              <p className="text-navy-100/60">
                Assinado em {dateLabel(overview.contract.current.signedAt)}
              </p>
            )}
          </div>
        ) : (
          <p className={EMPTY_CLS}>Nenhum contrato ativo.</p>
        )}
      </div>

      {/* Financeiro */}
      <div className={CARD_CLS}>
        <h3 className={TITLE_CLS}>Financeiro</h3>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-navy-100/40">Em aberto</p>
            <p className="font-medium text-white">
              {brl.format(overview.financeiro.emAberto)}
            </p>
          </div>
          <div>
            <p className="text-xs text-navy-100/40">Vencido</p>
            <p
              className={`font-medium ${overview.financeiro.vencido > 0 ? "text-red-300" : "text-white"}`}
            >
              {brl.format(overview.financeiro.vencido)}
            </p>
          </div>
          <div>
            <p className="text-xs text-navy-100/40">Pago (acumulado)</p>
            <p className="font-medium text-white">
              {brl.format(overview.financeiro.pagoAcumulado)}
            </p>
          </div>
          <div>
            <p className="text-xs text-navy-100/40">Próxima cobrança</p>
            <p className="font-medium text-white">
              {overview.financeiro.proximaCobranca
                ? `${brl.format(overview.financeiro.proximaCobranca.amount)} em ${fmtDate(overview.financeiro.proximaCobranca.dueDate)}`
                : "—"}
            </p>
          </div>
        </div>
      </div>

      {/* Operacional */}
      <div className={`${CARD_CLS} lg:col-span-2`}>
        <h3 className={TITLE_CLS}>Operacional</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="text-sm">
            <p className="text-xs text-navy-100/40">Tarefas abertas</p>
            <p className="font-medium text-white">
              {overview.operacional.tasksAbertas}
            </p>
            {overview.operacional.proximaTask ? (
              <p className="mt-1 text-navy-100/60">
                Próxima: {overview.operacional.proximaTask.title}
                {overview.operacional.proximaTask.dueDate
                  ? ` — ${fmtDate(overview.operacional.proximaTask.dueDate)}`
                  : ""}{" "}
                ({TASK_STATUS_LABELS[overview.operacional.proximaTask.status]})
              </p>
            ) : (
              <p className="mt-1 text-navy-100/40">Sem próxima tarefa.</p>
            )}
          </div>
          <div className="text-sm">
            <p className="text-xs text-navy-100/40">Reunião</p>
            {overview.operacional.meeting ? (
              <p className="mt-1 text-white">
                {overview.operacional.meeting.meeting.title} —{" "}
                {
                  MEETING_STATUS_LABELS[
                    overview.operacional.meeting.meeting.status
                  ]
                }
              </p>
            ) : (
              <p className="mt-1 text-navy-100/40">
                Nenhuma reunião registrada.
              </p>
            )}
          </div>
        </div>
      </div>

      <p className="text-xs text-navy-100/30 lg:col-span-2">
        <Link
          href="/dashboard/crm"
          className="hover:text-white hover:underline"
        >
          Abrir CRM
        </Link>{" "}
        ·{" "}
        <Link
          href="/dashboard/financeiro"
          className="hover:text-white hover:underline"
        >
          Abrir Financeiro
        </Link>
      </p>
    </div>
  );
}
