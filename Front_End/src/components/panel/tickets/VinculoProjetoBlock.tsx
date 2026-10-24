"use client";

/**
 * Vínculo do chamado com um projeto (MyFamily C2).
 *
 * Resolve o fluxo que trava a triagem: o solicitante indicou relação com
 * projeto e alguém de dentro precisa aprovar ou rejeitar. Consome SOMENTE as
 * rotas admin do C1.2:
 * - `GET  /api/painel/tickets/:id/projetos-elegiveis` — a lista exibida é a
 *   que a API devolver; elegibilidade nunca é recalculada aqui;
 * - `POST /api/painel/tickets/:id/vinculo-projeto` — o corpo leva só
 *   intenção (decisão, projeto, bug/melhoria, motivo). `billable` e
 *   `billingKind` nunca saem do navegador: o backend deriva a cobrança.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, FolderKanban, Link2, Loader2 } from "lucide-react";
import { projectLinkBlocksTriage } from "@backend/lib/tickets/project-link";
import type { TicketDTO, TicketWorkKind } from "@backend/lib/tickets/types";
import {
  BILLING_KIND_LABELS,
  WORK_KIND_LABELS,
} from "@backend/lib/tickets/types";
import { PORTAL_PHASE_LABELS } from "@frontend/components/tickets/PortalProjectSelect";

/** "Beta / Homologação" ou "Garantia até 15/10/2026" — só apresentação. */
function situationLabel(p: {
  reason: "BETA" | "WARRANTY";
  warrantyEndsAt: string | null;
}): string {
  if (p.reason === "WARRANTY" && p.warrantyEndsAt) {
    return `Garantia até ${new Date(p.warrantyEndsAt).toLocaleDateString("pt-BR")}`;
  }
  return PORTAL_PHASE_LABELS[p.reason];
}

interface EligibleProject {
  id: string;
  name: string;
  reason: "BETA" | "WARRANTY";
  warrantyEndsAt: string | null;
}

const REASON_LABELS: Record<EligibleProject["reason"], string> = {
  BETA: "Beta",
  WARRANTY: "Garantia",
};

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

function DecisaoForm({
  ticket,
  onDecided,
}: {
  ticket: TicketDTO;
  onDecided: (ticket: TicketDTO) => void;
}) {
  const [projects, setProjects] = useState<EligibleProject[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projectPlanId, setProjectPlanId] = useState("");
  const [workKind, setWorkKind] = useState<TicketWorkKind | "">("");
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState<"APPROVE" | "REJECT" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    fetch(`/api/painel/tickets/${ticket.id}/projetos-elegiveis`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok || !Array.isArray(j?.projects)) {
          setLoadError(j?.error || "Não foi possível carregar os projetos.");
          return;
        }
        setProjects(j.projects);
        // Projeto indicado no portal e ainda elegível: já vem selecionado.
        // Elegibilidade é a da API — nunca recalculada aqui.
        const requested = ticket.requestedProjectPlanId;
        if (
          requested &&
          (j.projects as EligibleProject[]).some((p) => p.id === requested)
        ) {
          setProjectPlanId((prev) => prev || requested);
        }
      })
      .catch(() => setLoadError("Sem resposta do servidor."));
  }, [ticket.id, ticket.requestedProjectPlanId]);

  useEffect(load, [load]);

  const requestedProject =
    ticket.requestedProjectPlanId && projects
      ? (projects.find((p) => p.id === ticket.requestedProjectPlanId) ?? null)
      : null;

  async function decide(decision: "APPROVE" | "REJECT") {
    setSending(decision);
    setError(null);
    const body =
      decision === "APPROVE"
        ? {
            decision,
            projectPlanId,
            workKind,
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          }
        : { decision, reason: reason.trim() };
    try {
      const res = await fetch(
        `/api/painel/tickets/${ticket.id}/vinculo-projeto`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ticket) {
        setError(j?.error || "Não foi possível registrar a decisão.");
        return;
      }
      onDecided(j.ticket);
    } catch {
      setError("Falha de conexão.");
    } finally {
      setSending(null);
    }
  }

  const canApprove = Boolean(projectPlanId && workKind) && !sending;
  const canReject = reason.trim().length >= 3 && !sending;

  return (
    <div className="space-y-3">
      {ticket.requestedProjectPlanId ? (
        <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3 text-sm">
          <p className="text-xs text-navy-100/50">
            Projeto indicado pelo solicitante:
          </p>
          <p className="font-medium text-white">
            {requestedProject?.name ?? ticket.projectReference ?? "—"}
          </p>
          <p className="mt-1 text-xs text-navy-100/60">
            Situação:{" "}
            {!projects ? (
              "verificando…"
            ) : requestedProject ? (
              <strong className="text-white">
                {situationLabel(requestedProject)}
              </strong>
            ) : (
              "não está mais em Beta nem em garantia válida — escolha outro projeto ou rejeite o vínculo."
            )}
          </p>
        </div>
      ) : (
        ticket.projectReference && (
          <p className="text-sm text-navy-100/70">
            Referência informada pelo usuário:{" "}
            <strong className="text-white">“{ticket.projectReference}”</strong>
          </p>
        )
      )}

      {loadError ? (
        <div>
          <p className="text-sm text-red-300">{loadError}</p>
          <button
            type="button"
            onClick={load}
            className="mt-2 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
          >
            Tentar de novo
          </button>
        </div>
      ) : !projects ? (
        <p className="text-sm text-navy-100/40">
          Carregando projetos elegíveis…
        </p>
      ) : (
        <div>
          <label htmlFor={`vinculo-projeto-${ticket.id}`} className={labelCls}>
            Projetos elegíveis
          </label>
          {projects.length === 0 ? (
            <p className="rounded-lg border border-dashed border-white/10 px-3 py-2 text-xs text-navy-100/50">
              Nenhum projeto em Beta ou com garantia válida. Rejeite o vínculo
              ou crie um projeto a partir deste chamado.
            </p>
          ) : (
            <select
              id={`vinculo-projeto-${ticket.id}`}
              className={fieldCls}
              value={projectPlanId}
              onChange={(e) => setProjectPlanId(e.target.value)}
            >
              <option value="">Selecione…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {REASON_LABELS[p.reason]}
                  {p.warrantyEndsAt
                    ? ` até ${new Date(p.warrantyEndsAt).toLocaleDateString("pt-BR")}`
                    : ""}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <fieldset>
        <legend className={labelCls}>Tipo</legend>
        <div className="flex flex-wrap gap-4">
          {(["BUG", "IMPROVEMENT"] as const).map((k) => (
            <label
              key={k}
              className="flex cursor-pointer items-center gap-2 text-sm text-white"
            >
              <input
                type="radio"
                name={`vinculo-tipo-${ticket.id}`}
                value={k}
                checked={workKind === k}
                onChange={() => setWorkKind(k)}
              />
              {WORK_KIND_LABELS[k]}
            </label>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-navy-100/40">
          A cobrança é definida pelo sistema: bug no Beta ou na garantia não é
          faturável; melhoria é sempre faturável.
        </p>
      </fieldset>

      <div>
        <label htmlFor={`vinculo-motivo-${ticket.id}`} className={labelCls}>
          Motivo (obrigatório para rejeitar)
        </label>
        <textarea
          id={`vinculo-motivo-${ticket.id}`}
          className={`${fieldCls} min-h-[60px]`}
          value={reason}
          maxLength={400}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => decide("APPROVE")}
          disabled={!canApprove}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending === "APPROVE" && (
            <Loader2 className="h-4 w-4 animate-spin" />
          )}
          Aprovar vínculo
        </button>
        <button
          type="button"
          onClick={() => decide("REJECT")}
          disabled={!canReject}
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-navy-100/80 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending === "REJECT" && <Loader2 className="h-4 w-4 animate-spin" />}
          Rejeitar vínculo
        </button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

export function VinculoProjetoBlock({
  ticket,
  isAdmin,
  onDecided,
  onCreateProject,
  canCreateProject = true,
}: {
  ticket: TicketDTO;
  isAdmin: boolean;
  onDecided: (ticket: TicketDTO) => void;
  /** Abre "Criar projeto a partir deste chamado" (admin). */
  onCreateProject: () => void;
  /** `false` quando o chamado já originou um projeto (um por chamado). */
  canCreateProject?: boolean;
}) {
  // Mesma regra que trava a triagem no backend — nunca uma segunda versão.
  const pending = projectLinkBlocksTriage(ticket);
  const [linkingLater, setLinkingLater] = useState(false);

  // Chamado sem relação com projeto e não-admin: nada a mostrar.
  if (!isAdmin && ticket.projectLinkState === "NONE" && !pending) return null;

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
        <Link2 className="h-3.5 w-3.5" aria-hidden />
        Vínculo com projeto
      </p>

      {ticket.projectLinkState === "APPROVED" && ticket.projectPlanId ? (
        <div className="space-y-2 text-sm">
          <p className="text-white">
            Vinculado como{" "}
            <strong>
              {ticket.workKind ? WORK_KIND_LABELS[ticket.workKind] : "—"}
            </strong>{" "}
            na etapa{" "}
            <strong>
              {ticket.projectStageCodeAtLink === "WARRANTY"
                ? "Garantia"
                : "Beta"}
            </strong>
            .
          </p>
          <p className="text-xs text-navy-100/60">
            Cobrança: {BILLING_KIND_LABELS[ticket.billingKind]}
          </p>
          <Link
            href={`/dashboard/planejamentos/${ticket.projectPlanId}`}
            className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:text-emerald-200"
          >
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            Abrir projeto
          </Link>
        </div>
      ) : pending || linkingLater ? (
        isAdmin ? (
          <DecisaoForm ticket={ticket} onDecided={onDecided} />
        ) : (
          <p className="text-sm text-navy-100/60">
            O solicitante indicou relação com um projeto
            {ticket.projectReference ? ` (“${ticket.projectReference}”)` : ""}.
            O vínculo é analisado por um administrador antes da triagem.
          </p>
        )
      ) : (
        <div className="space-y-2 text-sm">
          {ticket.projectLinkState === "REJECTED" ? (
            <p className="text-navy-100/70">
              Vínculo rejeitado
              {ticket.projectLinkReason ? `: ${ticket.projectLinkReason}` : "."}
            </p>
          ) : (
            <p className="text-navy-100/50">
              Sem relação com projeto informada.
            </p>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setLinkingLater(true)}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
            >
              Vincular a um projeto
            </button>
          )}
        </div>
      )}

      {isAdmin &&
        canCreateProject &&
        ticket.projectLinkState !== "APPROVED" && (
          <button
            type="button"
            onClick={onCreateProject}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 hover:bg-white/5"
          >
            <FolderKanban className="h-3.5 w-3.5" aria-hidden />
            Criar projeto a partir deste chamado
          </button>
        )}
    </div>
  );
}
