"use client";

/**
 * Bloco de TRIAGEM do chamado.
 *
 * Mostra a prévia financeira ANTES de concluir — inclusive a exposição que
 * já está aberta — porque quem tria precisa ver que aquele chamado vai
 * disparar (ou não) um pedido de aprovação, e não descobrir depois pelo
 * e-mail que saiu.
 *
 * Os números da prévia vêm do SERVIDOR. A decisão final também: este
 * componente nunca calcula faturamento por conta própria — reexibe o que o
 * backend calculou e recalculará no momento da gravação, sob lock.
 */

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CircleCheck,
  Loader2,
  Settings2,
  Timer,
} from "lucide-react";
import Link from "next/link";
import { PRIORITIES, PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import type { Priority } from "@backend/lib/tarefas/types";
import {
  TRIAGE_STATE_LABELS,
  type TicketAttachmentDTO,
  type TicketDTO,
} from "@backend/lib/tickets/types";
import {
  decideExposure,
  estimatedAmountCents,
  formatMinutes,
  toMinutePresets,
  triageSlaView,
} from "@backend/lib/tickets/triage";
import { TicketAttachments } from "./TicketAttachments";
import { TicketClientSelect, useTicketClientLink } from "./TicketClientLink";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const brl = (cents: number | null | undefined) =>
  cents == null
    ? "—"
    : (cents / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

interface Preview {
  hourlyRateCents: number | null;
  currentExposureCents: number;
  limitCents: number;
  estimatePresetMinutes: number[];
  triageSlaHours: number;
}

const CUSTOM = "custom";

/** Data/hora legível, no fuso de quem opera o painel. */
function dataBr(iso: string, comHora = false): string {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    ...(comHora ? { timeStyle: "short" } : {}),
  });
}

function Linha({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="text-xs text-navy-100/50">{label}</span>
      <span
        className={
          strong
            ? "text-sm font-semibold text-white"
            : "text-sm text-navy-100/80"
        }
      >
        {value}
      </span>
    </div>
  );
}

/** Resumo somente-leitura de um chamado já triado. */
function Resumo({ ticket }: { ticket: TicketDTO }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
        <CircleCheck className="h-3.5 w-3.5" />
        Triagem — {TRIAGE_STATE_LABELS[ticket.triageState]}
      </p>
      <Linha
        label="Faturável"
        value={ticket.billable === true ? "Sim" : "Não"}
      />
      <Linha
        label="Estimativa"
        value={
          ticket.estimatedMinutes == null
            ? "—"
            : formatMinutes(ticket.estimatedMinutes)
        }
      />
      {ticket.billable === true && (
        <>
          <Linha
            label="Valor/hora"
            value={brl(ticket.hourlyRateCentsSnapshot)}
          />
          <Linha
            label="Valor estimado"
            value={brl(ticket.estimatedAmountCents)}
            strong
          />
        </>
      )}
      {ticket.technicalAnalysis && (
        <div className="mt-3">
          <p className={labelCls}>Análise técnica</p>
          <p className="whitespace-pre-wrap rounded-lg bg-navy-950/50 p-3 text-sm text-navy-100/80">
            {ticket.technicalAnalysis}
          </p>
        </div>
      )}

      {/* A resposta do aprovador, com o motivo: sem ele, uma recusa ou um
          adiamento chega à equipe como um estado sem história. */}
      {ticket.approvalEscalatedAt && (
        <Linha
          label="Encaminhado ao 2º aprovador"
          value={dataBr(ticket.approvalEscalatedAt, true)}
        />
      )}
      {ticket.clientDecisionAt && (
        <div className="mt-3 rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <p className={labelCls}>Resposta do aprovador</p>
          <Linha
            label="Decidido em"
            value={dataBr(ticket.clientDecisionAt, true)}
          />
          {ticket.decidedByApproverEmail && (
            <Linha label="Por" value={ticket.decidedByApproverEmail} />
          )}
          {ticket.triageState === "DEFERRED" && ticket.deferredUntil && (
            <Linha
              label="Adiado até"
              value={dataBr(ticket.deferredUntil)}
              strong
            />
          )}
          {ticket.decisionReason && (
            <p className="mt-2 whitespace-pre-wrap rounded-lg bg-navy-950/50 p-3 text-sm text-navy-100/80">
              {ticket.decisionReason}
            </p>
          )}
        </div>
      )}
      <p className="mt-3 text-[11px] text-navy-100/40">
        O faturamento final considera as horas efetivamente executadas — a
        estimativa acima nunca é cobrada como valor fechado.
      </p>
    </div>
  );
}

export function TriagemBlock({
  ticket,
  onTriaged,
  canTriage,
  attachments,
}: {
  ticket: TicketDTO;
  onTriaged: () => void;
  /**
   * Evidência enviada na abertura, mostrada JUNTO do formulário.
   *
   * Quem tria decide complexidade, estimativa e faturabilidade — e decidir
   * isso sem ver o print do erro é decidir no escuro. A lista fica aqui,
   * acima dos campos, em vez de mais abaixo no modal: o mesmo componente do
   * detalhe (`TicketAttachments`), sem duplicar autorização nem JSX.
   */
  attachments: TicketAttachmentDTO[];
  /**
   * Só administrador conclui triagem (a rota exige `requireAdmin`). Esconder
   * o formulário não é o controle de acesso — é para o colaborador não ver
   * um formulário que o servidor recusaria.
   */
  canTriage: boolean;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [priority, setPriority] = useState<Priority>(ticket.priority);
  const [presetChoice, setPresetChoice] = useState<string>("");
  const [customMinutes, setCustomMinutes] = useState("");
  const [analysis, setAnalysis] = useState("");
  const [billable, setBillable] = useState<boolean | null>(null);
  const [reason, setReason] = useState("");
  // Client do chamado: começa no que o servidor sugere (vínculo atual ou o
  // único Client ativo do espaço) até quem tria escolher outro.
  const { link: clientLink, failed: clientLinkFailed } = useTicketClientLink(
    ticket.id,
    canTriage && ticket.triageState === "PENDING_TRIAGE",
  );
  const [clientChoice, setClientChoice] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    fetch(`/api/painel/tickets/${ticket.id}/triagem`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j?.preview) {
          setLoadError("Não foi possível carregar os dados da triagem.");
          return;
        }
        setPreview(j.preview);
        const presets = toMinutePresets(j.preview.estimatePresetMinutes);
        if (presets.length > 0) setPresetChoice(String(presets[0].minutes));
        else setPresetChoice(CUSTOM);
      })
      .catch(() => setLoadError("Sem resposta do servidor."))
      .finally(() => setLoading(false));
  }, [ticket.id]);

  useEffect(() => {
    // Sem permissão não há prévia a buscar: a rota devolveria 403.
    if (canTriage) load();
  }, [load, canTriage]);

  if (ticket.triageState !== "PENDING_TRIAGE") {
    return <Resumo ticket={ticket} />;
  }

  if (!canTriage) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 p-4">
        <p className="text-sm text-navy-100/60">
          Triagem pendente. Estimativa e cobrança são definidas por um
          administrador.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <p className="text-sm text-navy-100/40">Carregando dados da triagem…</p>
    );
  }
  if (loadError || !preview) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
        <p className="text-sm text-red-300">{loadError}</p>
        <button
          type="button"
          onClick={load}
          className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  const presets = toMinutePresets(preview.estimatePresetMinutes);
  const minutes =
    presetChoice === CUSTOM
      ? Number(customMinutes.replace(",", "."))
      : Number(presetChoice);
  const minutesValid = Number.isInteger(minutes) && minutes > 0;

  const rateMissing = preview.hourlyRateCents == null;
  const amount =
    minutesValid && preview.hourlyRateCents != null
      ? estimatedAmountCents(minutes, preview.hourlyRateCents)
      : null;
  const decision =
    billable === true && amount != null
      ? decideExposure({
          currentExposureCents: preview.currentExposureCents,
          ticketAmountCents: amount,
          limitCents: preview.limitCents,
        })
      : null;

  const sla = triageSlaView({
    dueAt: ticket.triageDueAt ? new Date(ticket.triageDueAt) : null,
    triagedAt: null,
    now: new Date(),
  });

  const chosenClient = clientChoice ?? clientLink?.suggestedClientId ?? "";

  const blockedByRate = billable === true && rateMissing;
  const canSubmit =
    billable !== null &&
    minutesValid &&
    analysis.trim().length >= 10 &&
    !blockedByRate &&
    !saving;

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/tickets/${ticket.id}/triagem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          priority,
          estimatedMinutes: minutes,
          technicalAnalysis: analysis.trim(),
          billable,
          billingReason: reason.trim() || undefined,
          // Sem a lista carregada, o campo nem vai: o servidor mantém o
          // vínculo como está, em vez de receber um "sem cliente" que
          // ninguém escolheu.
          ...(clientLink?.enabled ? { clientId: chosenClient || null } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível concluir a triagem.");
        return;
      }
      if (json.emailSent === false) {
        setError(
          "Triagem concluída, mas o e-mail ao solicitante não pôde ser enviado. Avise a equipe.",
        );
      }
      onTriaged();
    } catch {
      setError("Sem resposta do servidor. A triagem não foi concluída.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
          <Timer className="h-3.5 w-3.5" />
          Triagem
        </p>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            sla.status === "OVERDUE"
              ? "bg-red-500/20 text-red-300"
              : sla.status === "DUE_SOON"
                ? "bg-amber-500/20 text-amber-300"
                : "bg-white/5 text-navy-100/60"
          }`}
        >
          {sla.label}
        </span>
      </div>

      {/* A evidência fica ANTES dos campos: complexidade, estimativa e
          faturabilidade se decidem olhando o print do erro, não de memória. */}
      <TicketAttachments
        ticketId={ticket.id}
        attachments={attachments}
        label="Evidências enviadas"
        className="mb-3"
      />

      {ticket.projectReference && (
        <div className="mb-3 rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
            Referência de projeto informada pelo solicitante
          </p>
          <p className="mt-0.5 text-sm text-white">{ticket.projectReference}</p>
          <p className="mt-1 text-[11px] text-navy-100/40">
            Texto livre, sem vínculo. O vínculo real com o projeto é analisado
            em etapa própria.
          </p>
        </div>
      )}

      {clientLink?.enabled && (
        <div className="mb-3">
          <label className={labelCls} htmlFor="tri-client">
            Cliente{" "}
            <span className="text-navy-100/40">
              (para quem as horas são cobradas)
            </span>
          </label>
          <TicketClientSelect
            id="tri-client"
            link={clientLink}
            value={chosenClient}
            onChange={setClientChoice}
            className={inputCls}
            disabled={saving}
          />
        </div>
      )}
      {clientLinkFailed && (
        <p className="mb-3 text-[11px] text-navy-100/40">
          Não foi possível carregar os clientes. A triagem mantém o vínculo
          atual do chamado.
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="tri-priority">
            Prioridade operacional
          </label>
          <select
            id="tri-priority"
            className={inputCls}
            value={priority}
            onChange={(e) => setPriority(e.target.value as Priority)}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
          {ticket.priorityRequested && (
            <p className="mt-1 text-[11px] text-navy-100/40">
              Sugerida pelo solicitante:{" "}
              {PRIORITY_LABELS[ticket.priorityRequested]}
            </p>
          )}
        </div>

        <div>
          <label className={labelCls} htmlFor="tri-estimate">
            Estimativa
          </label>
          <select
            id="tri-estimate"
            className={inputCls}
            value={presetChoice}
            onChange={(e) => setPresetChoice(e.target.value)}
          >
            {presets.map((p) => (
              <option key={p.minutes} value={String(p.minutes)}>
                {p.label}
              </option>
            ))}
            <option value={CUSTOM}>Personalizado…</option>
          </select>
          {presetChoice === CUSTOM && (
            <input
              className={`${inputCls} mt-2`}
              placeholder="minutos"
              inputMode="numeric"
              value={customMinutes}
              onChange={(e) => setCustomMinutes(e.target.value)}
            />
          )}
        </div>
      </div>

      <div className="mt-3">
        <p className={labelCls}>Classificação de cobrança</p>
        <div className="flex gap-2">
          {[
            { value: true, label: "Faturável" },
            { value: false, label: "Não faturável" },
          ].map((opt) => (
            <button
              key={String(opt.value)}
              type="button"
              onClick={() => setBillable(opt.value)}
              className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium transition-all ${
                billable === opt.value
                  ? "border-emerald-400/70 bg-emerald-400/10 text-white"
                  : "border-white/10 bg-navy-950/40 text-navy-100/60 hover:border-white/20"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {billable === null && (
          <p className="mt-1 text-[11px] text-navy-100/40">
            Escolha explicitamente — não há padrão: um chamado sem decisão não é
            automaticamente cortesia.
          </p>
        )}
        {billable === false && (
          <input
            className={`${inputCls} mt-2`}
            placeholder="Motivo da isenção (opcional, fica no histórico)"
            value={reason}
            maxLength={400}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </div>

      {blockedByRate && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <Settings2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <p className="text-xs text-amber-200">
            Configure a Hora de Chamado em{" "}
            <Link
              href="/dashboard/configuracoes"
              className="underline hover:text-white"
            >
              Configurações → Precificação
            </Link>{" "}
            antes de concluir a triagem como faturável. O chamado continua
            aberto até lá.
          </p>
        </div>
      )}

      {billable === true && !rateMissing && (
        <div className="mt-3 rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <Linha label="Valor/hora" value={brl(preview.hourlyRateCents)} />
          <Linha label="Valor estimado" value={brl(amount)} strong />
          <div className="my-2 h-px bg-white/5" />
          <Linha
            label="Chamados abertos hoje"
            value={brl(preview.currentExposureCents)}
          />
          <Linha
            label="Depois deste"
            value={brl(decision?.projectedExposureCents ?? null)}
            strong
          />
          <Linha label="Limite configurado" value={brl(preview.limitCents)} />
        </div>
      )}

      <div className="mt-3">
        <label className={labelCls} htmlFor="tri-analysis">
          Análise técnica{" "}
          <span className="text-navy-100/40">
            (vai para o solicitante no e-mail)
          </span>
        </label>
        <textarea
          id="tri-analysis"
          className={`${inputCls} min-h-[92px] resize-y`}
          placeholder="O que foi identificado e o que será feito."
          value={analysis}
          maxLength={4000}
          onChange={(e) => setAnalysis(e.target.value)}
        />
      </div>

      {decision && (
        <div
          className={`mt-3 flex items-start gap-2 rounded-lg border p-3 ${
            decision.requiresClientApproval
              ? "border-amber-500/30 bg-amber-500/10"
              : "border-emerald-500/30 bg-emerald-500/10"
          }`}
        >
          {decision.requiresClientApproval ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          ) : (
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          )}
          <p
            className={`text-xs ${decision.requiresClientApproval ? "text-amber-200" : "text-emerald-200"}`}
          >
            {decision.requiresClientApproval
              ? "Passa do limite: o e-mail da triagem vai levar os botões de aprovação e a execução fica bloqueada até a resposta."
              : "Dentro do limite: a execução fica liberada assim que a triagem for concluída."}
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={!canSubmit}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {saving ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        Concluir triagem e avisar o solicitante
      </button>
      <p className="mt-2 text-center text-[11px] text-navy-100/30">
        Este é o único e-mail que o solicitante recebe sobre o chamado.
      </p>
    </div>
  );
}
