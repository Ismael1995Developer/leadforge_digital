"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  X,
  Building2,
  User as UserIcon,
  CircleDollarSign,
  Pencil,
  Trash2,
  Trophy,
  XCircle,
  Plus,
  Clock,
  FileSignature,
  CheckCircle2,
  Circle,
  ExternalLink,
  Mail,
} from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import type { DealDTO } from "@backend/lib/crm/types";
import {
  DEAL_STAGE_LABELS,
  DEAL_TEMPERATURE_LABELS,
} from "@backend/lib/crm/types";
import type {
  CommercialDiagnosis,
  CommercialDiagnosisPatch,
  DealCommercialDiagnosisView,
  RespostaDiagnostico,
} from "@backend/lib/crm/commercial-diagnosis";
import {
  OBJETIVO_PRINCIPAL_OPTIONS,
  PRINCIPAIS_DORES_OPTIONS,
  RESPOSTA_DIAGNOSTICO_VALUES,
} from "@backend/lib/crm/commercial-diagnosis";
import type { CrmContactDTO } from "@backend/lib/crm/contacts/types";
import type { ClientDTO } from "@backend/lib/clientes/types";
import {
  computeClientQualification,
  type QualificationField,
} from "@backend/lib/clientes/qualification";
import { ClienteForm } from "@frontend/components/panel/clientes/ClienteForm";
import type {
  TaskDTO,
  TaskStatus,
  TaskType,
  FollowUpResult,
} from "@backend/lib/tarefas/types";
import {
  TASK_STATUS_LABELS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  FOLLOW_UP_RESULTS,
  FOLLOW_UP_RESULT_LABELS,
} from "@backend/lib/tarefas/types";
import type {
  ProposalDTO,
  ProposalPanelDTO,
} from "@backend/lib/propostas/types";
import { PROPOSAL_STATUS_LABELS } from "@backend/lib/propostas/types";
import {
  deriveCanonicalProposal,
  getAmbiguityResolutionCandidates,
} from "@backend/lib/propostas/proposal-selection";
import type { CommercialFlowEventDTO } from "@backend/lib/comercial/eventos";
import type { SpaceId } from "@backend/lib/spaces/config";
import { EnviarWhatsAppModal } from "./EnviarWhatsAppModal";
import { EnviarEmailModal } from "./EnviarEmailModal";
import { Modal } from "@frontend/components/panel/Modal";
import { PropostaForm } from "@frontend/components/panel/propostas/PropostaForm";
import { ConvertToAcquisition } from "./ConvertToAcquisition";
import { StartAcquisitionTrial } from "./StartAcquisitionTrial";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { useEquipe } from "@frontend/components/panel/shared/panel-queries";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

function fmtDate(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const TABS = [
  { id: "geral", label: "Visão geral" },
  { id: "contatos", label: "Contatos" },
  { id: "tarefas", label: "Tarefas" },
  { id: "propostas", label: "Propostas" },
  { id: "diagnostico", label: "Diagnóstico" },
  { id: "qualificacao", label: "Qualificação" },
  { id: "historico", label: "Histórico" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const fieldCls = "rounded-lg border border-white/5 bg-navy-950/40 p-3";
const fieldLabelCls = "text-[11px] uppercase tracking-wide text-navy-100/40";
const fieldValueCls = "mt-1 text-sm text-white";

export function DealDetail({
  dealId,
  spaceId,
  onClose,
  onEdit,
  onChanged,
  onDeleted,
}: {
  dealId: string;
  spaceId: SpaceId;
  onClose: () => void;
  onEdit: (deal: DealDTO) => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [deal, setDeal] = useState<DealDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabId>("geral");
  const [confirmingLost, setConfirmingLost] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [lossReasonId, setLossReasonId] = useState("");
  const [lossReasons, setLossReasons] = useState<
    { id: string; name: string }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showWhatsApp, setShowWhatsApp] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [showProposal, setShowProposal] = useState(false);
  const [confirmingDuplicateProposal, setConfirmingDuplicateProposal] =
    useState(false);

  const loadDeal = useCallback(async () => {
    const res = await fetch(`/api/painel/crm/${dealId}`);
    if (res.ok) {
      const json = await res.json();
      setDeal(json.deal);
    }
  }, [dealId]);

  useEffect(() => {
    setLoading(true);
    loadDeal().finally(() => setLoading(false));
  }, [loadDeal]);

  useEffect(() => {
    fetch("/api/painel/crm/catalogo?kind=LOSS_REASON")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setLossReasons(j?.items ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  async function patchStage(
    stage: "WON" | "LOST",
    extra?: Record<string, unknown>,
  ) {
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/painel/crm/${dealId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage, ...extra }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao atualizar negócio");
      setDeal(json.deal);
      onChanged();
      setConfirmingLost(false);
      setLossReasonId("");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Erro ao atualizar");
    } finally {
      setBusy(false);
    }
  }

  // PR 8 (item 6): "Marcar como perdido" agora é uma ação dedicada
  // (`POST .../perder`, exige `lossReasonId` válido no servidor) — o PATCH
  // genérico (`patchStage`, acima) bloqueia qualquer entrada nova em LOST
  // desde este PR (`entersLost` em lib/crm.updateDeal), então este botão
  // precisa do endpoint novo, nunca mais do PATCH.
  async function markLost() {
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/painel/crm/${dealId}/perder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lossReasonId }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Erro ao marcar como perdido");
      }
      setDeal(json.deal);
      onChanged();
      setConfirmingLost(false);
      setLossReasonId("");
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "Erro ao marcar como perdido",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/painel/crm/${dealId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Erro ao excluir negócio");
      onDeleted();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Erro ao excluir");
      setBusy(false);
    }
  }

  /**
   * Antes de abrir o formulário de proposta, verifica se o negócio já tem
   * alguma proposta "viva" (nem recusada/expirada/cancelada) — evita gerar
   * duplicata sem avisar (§6 do briefing).
   */
  async function openProposalForm() {
    setActionError(null);
    try {
      const res = await fetch(
        `/api/painel/propostas?dealId=${dealId}&pageSize=100`,
      );
      const json = res.ok ? await res.json() : null;
      const proposals: ProposalDTO[] = json?.proposals ?? [];
      const hasOpenProposal = proposals.some(
        (p) => !["REJECTED", "EXPIRED", "CANCELLED"].includes(p.status),
      );
      if (hasOpenProposal && !confirmingDuplicateProposal) {
        setConfirmingDuplicateProposal(true);
        return;
      }
      setConfirmingDuplicateProposal(false);
      setShowProposal(true);
    } catch {
      setShowProposal(true);
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-8"
        onClick={onClose}
      >
        <div
          className="my-auto w-full max-w-4xl rounded-2xl border border-white/10 bg-navy-900 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {loading || !deal ? (
            <div className="p-10 text-center text-sm text-navy-100/40">
              Carregando negócio...
            </div>
          ) : (
            <>
              {/* Cabeçalho */}
              <div className="border-b border-white/10 px-6 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-bold text-white">
                      {deal.title}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-navy-100/60">
                      {deal.clientName && (
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="h-3.5 w-3.5" />
                          {deal.clientName}
                        </span>
                      )}
                      {deal.contactName && (
                        <span className="inline-flex items-center gap-1">
                          <UserIcon className="h-3.5 w-3.5" />
                          {deal.contactName}
                        </span>
                      )}
                      {deal.assigneeName && (
                        <span>Responsável: {deal.assigneeName}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Fechar"
                    className="rounded-lg p-1 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span
                    className="rounded-full bg-orange-500/15 px-2.5 py-1 text-xs font-medium text-orange-300"
                    style={
                      deal.stageColor
                        ? {
                            backgroundColor: `${deal.stageColor}26`,
                            color: deal.stageColor,
                          }
                        : undefined
                    }
                  >
                    {deal.stageName ?? DEAL_STAGE_LABELS[deal.stage]}
                  </span>
                  {deal.temperature && (
                    <span className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-navy-100/70">
                      {DEAL_TEMPERATURE_LABELS[deal.temperature]}
                    </span>
                  )}
                  {deal.estimatedValue != null && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300">
                      <CircleDollarSign className="h-3 w-3" />
                      {brl.format(deal.estimatedValue)}
                    </span>
                  )}
                  {deal.probability != null && (
                    <span className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-navy-100/70">
                      {deal.probability}% de chance
                    </span>
                  )}
                  {deal.tagNames.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-navy-100/70"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                {/* Lead de Prospecção que quer o produto: leva para o funil de
                    Aquisição Digital (o servidor confere tudo de novo). */}
                {deal.stage !== "WON" &&
                  deal.stage !== "LOST" &&
                  !LIFECYCLE_PIPELINE_STAGES.some(
                    (s) => s.slug === deal.stageSlug,
                  ) && (
                    <div className="mt-4">
                      <ConvertToAcquisition
                        dealId={deal.id}
                        hasClient={Boolean(deal.clientId)}
                        onConverted={() => {
                          loadDeal();
                          onChanged();
                        }}
                      />
                    </div>
                  )}

                {/* Convertido e parado no checkout: inicia o teste (4E.10). */}
                {deal.stage !== "WON" &&
                  deal.stage !== "LOST" &&
                  deal.stageSlug === "checkout_iniciado" &&
                  deal.clientId && (
                    <div className="mt-4">
                      <StartAcquisitionTrial
                        dealId={deal.id}
                        onStarted={() => {
                          loadDeal();
                          onChanged();
                        }}
                      />
                    </div>
                  )}

                {/* Ações rápidas */}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onEdit(deal)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWhatsApp(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10"
                  >
                    <FaWhatsapp className="h-3.5 w-3.5" />
                    Enviar WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowEmail(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 px-3 py-1.5 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Enviar e-mail
                  </button>
                  <button
                    type="button"
                    onClick={openProposalForm}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <FileSignature className="h-3.5 w-3.5" />
                    Gerar proposta
                  </button>
                  {deal.stage !== "WON" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => patchStage("WON")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10 disabled:opacity-50"
                    >
                      <Trophy className="h-3.5 w-3.5" />
                      Marcar como ganho
                    </button>
                  )}
                  {deal.stage !== "LOST" && !confirmingLost && (
                    <button
                      type="button"
                      onClick={() => setConfirmingLost(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Marcar como perdido
                    </button>
                  )}
                  {!confirmingDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(true)}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Excluir
                    </button>
                  ) : (
                    <span className="ml-auto inline-flex items-center gap-2 text-xs text-red-300">
                      Excluir este negócio?
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleDelete}
                        className="rounded-lg border border-red-500/40 px-2.5 py-1 font-semibold hover:bg-red-500/10 disabled:opacity-50"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingDelete(false)}
                        className="rounded-lg border border-white/10 px-2.5 py-1 text-navy-100/60 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </span>
                  )}
                </div>

                {/* PR 8 (item 10): estado da janela de recuperação — só
                    leitura, sem contador em tempo real (o prazo já vem
                    calculado do servidor a cada carregamento). */}
                {deal.stageSlug === "renegociacao" &&
                  deal.proposalRecoveryDeadline && (
                    <p className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">
                      Proposta expirada — em recuperação. Prazo até{" "}
                      {fmtDate(deal.proposalRecoveryDeadline)}.
                    </p>
                  )}

                {confirmingDuplicateProposal && (
                  <div className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
                    <p className="mb-2 flex items-center gap-2 text-xs text-amber-200">
                      Este negócio já tem uma proposta em andamento. Gerar outra
                      mesmo assim?
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmingDuplicateProposal(false);
                          setShowProposal(true);
                        }}
                        className="rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/30"
                      >
                        Gerar mesmo assim
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingDuplicateProposal(false)}
                        className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/60 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}

                {confirmingLost && (
                  <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 p-3">
                    <label className="mb-1 block text-xs font-medium text-navy-100/60">
                      Motivo da perda *
                    </label>
                    <div className="flex gap-2">
                      <select
                        autoFocus
                        className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-red-400/60 focus:outline-none"
                        value={lossReasonId}
                        onChange={(e) => setLossReasonId(e.target.value)}
                      >
                        <option value="" className="bg-navy-950">
                          Selecione um motivo
                        </option>
                        {lossReasons.map((r) => (
                          <option
                            key={r.id}
                            value={r.id}
                            className="bg-navy-950"
                          >
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busy || !lossReasonId}
                        onClick={markLost}
                        className="shrink-0 rounded-lg bg-red-500/20 px-3 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/30 disabled:opacity-50"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingLost(false)}
                        className="shrink-0 rounded-lg border border-white/10 px-3 py-2 text-xs text-navy-100/60 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}

                {actionError && (
                  <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400">
                    {actionError}
                  </p>
                )}
              </div>

              {/* Abas */}
              <div className="flex gap-1 overflow-x-auto border-b border-white/10 px-4">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                      tab === t.id
                        ? "border-orange-400 text-white"
                        : "border-transparent text-navy-100/50 hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="max-h-[60vh] overflow-y-auto p-6">
                {tab === "geral" && <VisaoGeralTab deal={deal} />}
                {tab === "contatos" && <ContatosTab deal={deal} />}
                {tab === "tarefas" && <TarefasTab deal={deal} />}
                {tab === "propostas" && (
                  <PropostasTab
                    deal={deal}
                    onDealChanged={() => {
                      loadDeal();
                      onChanged();
                    }}
                  />
                )}
                {tab === "diagnostico" && (
                  <DiagnosticoTab
                    dealId={deal.id}
                    stageSlug={deal.stageSlug}
                    onConcluded={() => {
                      loadDeal();
                      onChanged();
                    }}
                  />
                )}
                {tab === "qualificacao" && (
                  <QualificacaoTab
                    dealId={deal.id}
                    clientId={deal.clientId}
                    stageSlug={deal.stageSlug}
                    onConcluded={() => {
                      loadDeal();
                      onChanged();
                    }}
                  />
                )}
                {tab === "historico" && <HistoricoTab dealId={deal.id} />}
              </div>
            </>
          )}
        </div>
      </div>
      {showWhatsApp && deal && (
        <EnviarWhatsAppModal
          dealId={deal.id}
          spaceId={spaceId}
          onClose={() => setShowWhatsApp(false)}
          onSent={() => {
            loadDeal();
            onChanged();
          }}
        />
      )}
      {showEmail && deal && (
        <EnviarEmailModal
          dealId={deal.id}
          spaceId={spaceId}
          onClose={() => setShowEmail(false)}
          onSent={() => {
            loadDeal();
            onChanged();
          }}
        />
      )}
      {showProposal && deal && (
        <Modal title="Gerar proposta" onClose={() => setShowProposal(false)}>
          <PropostaForm
            prefillDealId={deal.id}
            prefillClientId={deal.clientId ?? undefined}
            prefillTitle={
              deal.clientName && deal.interest
                ? `${deal.clientName} — ${deal.interest}`
                : deal.title
            }
            onCancel={() => setShowProposal(false)}
            onSuccess={() => {
              setShowProposal(false);
              loadDeal();
              onChanged();
            }}
          />
        </Modal>
      )}
    </>
  );
}

/**
 * Sugestão de próxima ação por IA local (Ollama, CRM Fase 6) — sob demanda
 * (botão), nunca automática: a chamada pode levar dezenas de segundos em
 * CPU. Sem fallback simulado: se o Ollama não responder, mostra o erro real
 * (ex.: serviço fora do ar) em vez de inventar uma sugestão.
 */
function AiSuggestionBox({ dealId }: { dealId: string }) {
  const [loading, setLoading] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Guarda o AbortController da chamada em andamento — permite ao usuário
  // cancelar uma requisição travada em vez de ficar preso esperando o
  // timeout do servidor (até 90s por padrão, ver OLLAMA_TIMEOUT_MS).
  const controllerRef = useRef<AbortController | null>(null);

  const generate = async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError(null);
    setSuggestion(null);
    try {
      const res = await fetch(`/api/painel/crm/${dealId}/sugestao`, {
        method: "POST",
        signal: controller.signal,
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? "Não foi possível gerar a sugestão.");
        return;
      }
      setSuggestion(j.suggestion as string);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // Cancelado pelo próprio usuário — não é erro, não mostra mensagem.
        return;
      }
      setError("Não foi possível gerar a sugestão.");
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      setLoading(false);
    }
  };

  const cancel = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setLoading(false);
  };

  return (
    <div className={`${fieldCls} sm:col-span-2`}>
      <div className="flex items-center justify-between gap-3">
        <p className={fieldLabelCls}>Sugestão de próxima ação (IA local)</p>
        <div className="flex shrink-0 items-center gap-2">
          {loading && (
            <button
              type="button"
              onClick={cancel}
              className="rounded-lg border border-white/10 px-3 py-1 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              Cancelar
            </button>
          )}
          <button
            type="button"
            onClick={generate}
            disabled={loading}
            className="rounded-lg border border-white/10 px-3 py-1 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            {loading
              ? "Gerando..."
              : suggestion
                ? "Gerar de novo"
                : "Gerar sugestão"}
          </button>
        </div>
      </div>
      {loading && (
        <p className="mt-2 text-xs text-navy-100/40">
          Pode levar até 90s (roda localmente, sem custo).
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
      {suggestion && (
        <p className="mt-2 whitespace-pre-line text-sm text-white">
          {suggestion}
        </p>
      )}
    </div>
  );
}

// ------------------------------ Diagnóstico (PR 4) ------------------------------

const RESPOSTA_LABELS: Record<RespostaDiagnostico, string> = {
  SIM: "Sim",
  NAO: "Não",
  NAO_SEI: "Não sei",
  NAO_SE_APLICA: "N/A",
};

const PRESENCA_DIGITAL_FIELDS: {
  key: keyof CommercialDiagnosis["presencaDigital"];
  label: string;
  linkKey?: keyof DealCommercialDiagnosisView["digitalPresenceLinks"];
}[] = [
  { key: "site", label: "Site", linkKey: "site" },
  { key: "googleBusinessProfile", label: "Google Business Profile" },
  { key: "instagram", label: "Instagram", linkKey: "instagram" },
  { key: "facebook", label: "Facebook", linkKey: "facebook" },
];

const AQUISICAO_RESPOSTA_FIELDS: {
  key: "metaAds" | "googleAds";
  label: string;
}[] = [
  { key: "metaAds", label: "Meta Ads" },
  { key: "googleAds", label: "Google Ads" },
];

const ATENDIMENTO_FIELDS: {
  key: keyof CommercialDiagnosis["atendimento"];
  label: string;
}[] = [
  { key: "whatsappComercial", label: "WhatsApp comercial" },
  { key: "crm", label: "CRM" },
  { key: "automacoes", label: "Automações" },
];

function emptyDiagnosis(): CommercialDiagnosis {
  return {
    presencaDigital: {
      site: null,
      googleBusinessProfile: null,
      instagram: null,
      facebook: null,
    },
    aquisicao: { metaAds: null, googleAds: null, outrosCanais: null },
    atendimento: { whatsappComercial: null, crm: null, automacoes: null },
    negocio: {
      objetivoPrincipal: null,
      principaisDores: null,
      observacoes: null,
    },
    updatedAt: "",
  };
}

/** Semeia o rascunho com o valor salvo; onde ainda estiver vazio, usa a
 *  sugestão do onboarding como preenchimento inicial (nunca sobrescreve
 *  valor já salvo — o back-end já garante isso, aqui só monta a UI). */
function seedDraft(view: DealCommercialDiagnosisView): CommercialDiagnosis {
  const base = view.commercialDiagnosis ?? emptyDiagnosis();
  const s = view.suggestedPrefill;
  if (!s) return base;
  return {
    presencaDigital: { ...base.presencaDigital, ...s.presencaDigital },
    aquisicao: { ...base.aquisicao, ...s.aquisicao },
    atendimento: { ...base.atendimento, ...s.atendimento },
    negocio: { ...base.negocio, ...s.negocio },
    updatedAt: base.updatedAt,
  };
}

function suggestedKeySet(
  suggestion: DealCommercialDiagnosisView["suggestedPrefill"],
): Set<string> {
  const keys = new Set<string>();
  if (!suggestion) return keys;
  (["presencaDigital", "aquisicao", "atendimento", "negocio"] as const).forEach(
    (group) => {
      Object.keys(suggestion[group] ?? {}).forEach((k) =>
        keys.add(`${group}.${k}`),
      );
    },
  );
  return keys;
}

function DiagnosticoCard({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className={fieldCls}>
      <p className="mb-3 text-sm font-semibold text-white">{title}</p>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function RespostaField({
  label,
  value,
  suggested,
  presenceSemantics = false,
  href,
  onChange,
}: {
  label: string;
  value: RespostaDiagnostico | null;
  suggested: boolean;
  presenceSemantics?: boolean;
  href?: string;
  onChange: (v: RespostaDiagnostico | null) => void;
}) {
  const presenceStatus =
    value === "SIM"
      ? {
          label: "Encontrado",
          Icon: CheckCircle2,
          className: "text-emerald-300",
        }
      : value === "NAO"
        ? { label: "Não encontrado", Icon: XCircle, className: "text-red-300" }
        : value == null
          ? {
              label: "Não verificado",
              Icon: Circle,
              className: "text-navy-100/50",
            }
          : null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={fieldLabelCls}>
          {label}
          {suggested && (
            <span className="ml-1.5 normal-case text-orange-300/70">
              (sugerido pelo onboarding)
            </span>
          )}
        </p>
        {href && value === "SIM" && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 text-xs text-orange-300 hover:underline"
          >
            Abrir <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      {presenceSemantics && presenceStatus && (
        <p
          className={`mt-1 inline-flex items-center gap-1.5 text-xs ${presenceStatus.className}`}
        >
          <presenceStatus.Icon className="h-3.5 w-3.5" />
          {presenceStatus.label}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {RESPOSTA_DIAGNOSTICO_VALUES.map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(value === opt ? null : opt)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              value === opt
                ? "border-orange-400/60 bg-orange-500/15 text-orange-300"
                : "border-white/10 text-navy-100/70 hover:bg-white/5 hover:text-white"
            }`}
          >
            {RESPOSTA_LABELS[opt]}
          </button>
        ))}
      </div>
    </div>
  );
}

function AllowlistChips({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: string[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div>
      <p className={fieldLabelCls}>{label}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => onToggle(opt)}
            className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
              selected.includes(opt)
                ? "bg-orange-500/20 text-orange-300"
                : "bg-white/5 text-navy-100/60 hover:bg-white/10"
            }`}
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  );
}

function DiagnosticoTab({
  dealId,
  stageSlug,
  onConcluded,
}: {
  dealId: string;
  stageSlug?: string | null;
  onConcluded: () => void;
}) {
  const [view, setView] = useState<DealCommercialDiagnosisView | null>(null);
  const [draft, setDraft] = useState<CommercialDiagnosis>(emptyDiagnosis());
  const [suggestedKeys, setSuggestedKeys] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [outroCanalInput, setOutroCanalInput] = useState("");
  const [concluding, setConcluding] = useState(false);
  const [concludeError, setConcludeError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/painel/crm/${dealId}/diagnostico`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: DealCommercialDiagnosisView | null) => {
        if (!active || !j) return;
        setView(j);
        setDraft(seedDraft(j));
        setSuggestedKeys(suggestedKeySet(j.suggestedPrefill));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dealId]);

  function markDirty() {
    setSaveSuccess(false);
    setSaveError(null);
  }

  function setResposta(
    group: "presencaDigital" | "aquisicao" | "atendimento",
    key: string,
    value: RespostaDiagnostico | null,
  ) {
    setDraft((d) => ({ ...d, [group]: { ...d[group], [key]: value } }));
    markDirty();
  }

  function toggleAllowlisted(
    field: "objetivoPrincipal" | "principaisDores",
    value: string,
  ) {
    setDraft((d) => {
      const current = d.negocio[field] ?? [];
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      return {
        ...d,
        negocio: { ...d.negocio, [field]: next.length > 0 ? next : null },
      };
    });
    markDirty();
  }

  function addOutroCanal() {
    const v = outroCanalInput.trim();
    if (!v) return;
    setDraft((d) => {
      const current = d.aquisicao.outrosCanais ?? [];
      if (current.includes(v) || current.length >= 10) return d;
      return {
        ...d,
        aquisicao: { ...d.aquisicao, outrosCanais: [...current, v] },
      };
    });
    setOutroCanalInput("");
    markDirty();
  }

  function removeOutroCanal(v: string) {
    setDraft((d) => {
      const next = (d.aquisicao.outrosCanais ?? []).filter((c) => c !== v);
      return {
        ...d,
        aquisicao: {
          ...d.aquisicao,
          outrosCanais: next.length > 0 ? next : null,
        },
      };
    });
    markDirty();
  }

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    setSaveSuccess(false);
    try {
      const patch: CommercialDiagnosisPatch = {
        presencaDigital: draft.presencaDigital,
        aquisicao: draft.aquisicao,
        atendimento: draft.atendimento,
        negocio: draft.negocio,
      };
      const res = await fetch(`/api/painel/crm/${dealId}/diagnostico`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar diagnóstico");
      setView(json);
      setDraft(seedDraft(json));
      setSuggestedKeys(suggestedKeySet(json.suggestedPrefill));
      setSaveSuccess(true);
    } catch (e) {
      setSaveError(
        e instanceof Error ? e.message : "Erro ao salvar diagnóstico",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleConcludeDiagnosis() {
    setConcluding(true);
    setConcludeError(null);
    try {
      const res = await fetch(
        `/api/painel/crm/${dealId}/concluir-diagnostico`,
        { method: "POST" },
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Erro ao concluir diagnóstico");
      }
      onConcluded();
    } catch (e) {
      setConcludeError(
        e instanceof Error ? e.message : "Erro ao concluir diagnóstico",
      );
    } finally {
      setConcluding(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  const completion = view?.completion;
  const savedUpdatedAt = view?.commercialDiagnosis?.updatedAt;
  const canConclude =
    stageSlug === "diagnostico" && completion?.state === "concluido";

  return (
    <div className="space-y-4">
      <div
        className={`${fieldCls} flex flex-wrap items-center justify-between gap-3`}
      >
        <div>
          <p className="text-sm font-semibold text-white">Diagnóstico</p>
          <p className="text-xs text-navy-100/50">
            {completion
              ? `${completion.answeredCount}/${completion.totalCount} preenchido`
              : ""}
            {completion?.state === "concluido" && " · concluído"}
            {savedUpdatedAt &&
              ` · atualizado em ${fmtDateTime(savedUpdatedAt)}`}
          </p>
        </div>
        {completion && (
          <div className="h-1.5 w-32 shrink-0 overflow-hidden rounded-full bg-white/5">
            <div
              className="h-full rounded-full bg-orange-400 transition-all"
              style={{
                width: `${(completion.answeredCount / completion.totalCount) * 100}%`,
              }}
            />
          </div>
        )}
      </div>

      <DiagnosticoCard title="Presença Digital">
        {PRESENCA_DIGITAL_FIELDS.map((f) => (
          <RespostaField
            key={f.key}
            label={f.label}
            value={draft.presencaDigital[f.key]}
            suggested={suggestedKeys.has(`presencaDigital.${f.key}`)}
            presenceSemantics
            href={f.linkKey ? view?.digitalPresenceLinks[f.linkKey] : undefined}
            onChange={(v) => setResposta("presencaDigital", f.key, v)}
          />
        ))}
      </DiagnosticoCard>

      <DiagnosticoCard title="Aquisição">
        {AQUISICAO_RESPOSTA_FIELDS.map((f) => (
          <RespostaField
            key={f.key}
            label={f.label}
            value={draft.aquisicao[f.key]}
            suggested={suggestedKeys.has(`aquisicao.${f.key}`)}
            onChange={(v) => setResposta("aquisicao", f.key, v)}
          />
        ))}
        <div>
          <p className={fieldLabelCls}>Outros canais</p>
          {(draft.aquisicao.outrosCanais ?? []).length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {(draft.aquisicao.outrosCanais ?? []).map((c) => (
                <span
                  key={c}
                  className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2.5 py-1 text-xs text-navy-100/70"
                >
                  {c}
                  <button
                    type="button"
                    onClick={() => removeOutroCanal(c)}
                    className="text-navy-100/40 hover:text-white"
                    aria-label={`Remover ${c}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={outroCanalInput}
              onChange={(e) => setOutroCanalInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addOutroCanal();
                }
              }}
              maxLength={60}
              placeholder="Ex.: TikTok Ads"
              className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={addOutroCanal}
              className="shrink-0 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
            >
              Adicionar
            </button>
          </div>
        </div>
      </DiagnosticoCard>

      <DiagnosticoCard title="Atendimento">
        {ATENDIMENTO_FIELDS.map((f) => (
          <RespostaField
            key={f.key}
            label={f.label}
            value={draft.atendimento[f.key]}
            suggested={suggestedKeys.has(`atendimento.${f.key}`)}
            onChange={(v) => setResposta("atendimento", f.key, v)}
          />
        ))}
      </DiagnosticoCard>

      <DiagnosticoCard title="Negócio">
        <AllowlistChips
          label="Objetivo principal"
          options={OBJETIVO_PRINCIPAL_OPTIONS}
          selected={draft.negocio.objetivoPrincipal ?? []}
          onToggle={(v) => toggleAllowlisted("objetivoPrincipal", v)}
        />
        <AllowlistChips
          label="Principais dores"
          options={PRINCIPAIS_DORES_OPTIONS}
          selected={draft.negocio.principaisDores ?? []}
          onToggle={(v) => toggleAllowlisted("principaisDores", v)}
        />
        <div>
          <p className={fieldLabelCls}>Observações</p>
          <textarea
            value={draft.negocio.observacoes ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              setDraft((d) => ({
                ...d,
                negocio: { ...d.negocio, observacoes: v || null },
              }));
              markDirty();
            }}
            maxLength={500}
            rows={2}
            placeholder="Observações curtas, se necessário"
            className="mt-1.5 w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          />
          <p className="mt-1 text-right text-[10px] text-navy-100/30">
            {(draft.negocio.observacoes ?? "").length}/500
          </p>
        </div>
      </DiagnosticoCard>

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="rounded-lg border border-orange-500/30 bg-orange-500/10 px-4 py-2 text-xs font-semibold text-orange-300 transition-colors hover:bg-orange-500/20 disabled:opacity-50"
        >
          {saving ? "Salvando..." : "Salvar diagnóstico"}
        </button>
        {saveSuccess && (
          <span className="text-xs text-emerald-300">Diagnóstico salvo.</span>
        )}
        {saveError && <span className="text-xs text-red-400">{saveError}</span>}
      </div>

      {stageSlug === "diagnostico" && (
        <div className={`${fieldCls} flex flex-wrap items-center gap-3`}>
          <button
            type="button"
            disabled={!canConclude || concluding}
            onClick={handleConcludeDiagnosis}
            title={
              canConclude
                ? undefined
                : "Preencha os 11 itens do Diagnóstico pra liberar esta ação."
            }
            className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {concluding ? "Concluindo..." : "Concluir Diagnóstico"}
          </button>
          <span className="text-xs text-navy-100/50">
            Move o negócio para a etapa Qualificação.
          </span>
          {concludeError && (
            <span className="text-xs text-red-400">{concludeError}</span>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------ Qualificação (PR 5) ------------------------------

const QUALIFICATION_CHECKLIST: {
  field: QualificationField;
  label: string;
}[] = [
  { field: "client", label: "Cliente identificado" },
  { field: "personType", label: "Tipo de pessoa (PF/PJ)" },
  { field: "cpfCnpj", label: "CPF/CNPJ válido" },
  { field: "companyName", label: "Nome/Razão social" },
  { field: "contactName", label: "Responsável (só PJ)" },
  { field: "email", label: "E-mail" },
  { field: "whatsapp", label: "WhatsApp" },
];

function QualificacaoTab({
  dealId,
  clientId,
  stageSlug,
  onConcluded,
}: {
  dealId: string;
  clientId: string | null;
  stageSlug?: string | null;
  onConcluded: () => void;
}) {
  const [client, setClient] = useState<ClientDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingClient, setEditingClient] = useState(false);
  const [concluding, setConcluding] = useState(false);
  const [concludeError, setConcludeError] = useState<string | null>(null);

  const loadClient = useCallback(async () => {
    if (!clientId) {
      setClient(null);
      return;
    }
    const res = await fetch(`/api/painel/clientes/${clientId}`);
    if (res.ok) {
      const json = await res.json();
      setClient(json.client);
    }
  }, [clientId]);

  useEffect(() => {
    setLoading(true);
    loadClient().finally(() => setLoading(false));
  }, [loadClient]);

  async function handleConcludeQualification() {
    setConcluding(true);
    setConcludeError(null);
    try {
      const res = await fetch(
        `/api/painel/crm/${dealId}/concluir-qualificacao`,
        { method: "POST" },
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Erro ao concluir qualificação");
      }
      onConcluded();
    } catch (e) {
      setConcludeError(
        e instanceof Error ? e.message : "Erro ao concluir qualificação",
      );
    } finally {
      setConcluding(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  const result = computeClientQualification(client);
  const visibleItems = QUALIFICATION_CHECKLIST.filter(
    (item) =>
      item.field === "client" ||
      (!!client &&
        (item.field !== "contactName" || client.personType === "PJ")),
  );
  const okCount = visibleItems.filter(
    (item) => !result.missing.includes(item.field),
  ).length;
  const canConclude = stageSlug === "qualificacao" && result.qualified;

  return (
    <div className="space-y-4">
      <div
        className={`${fieldCls} flex flex-wrap items-center justify-between gap-3`}
      >
        <div>
          <p className="text-sm font-semibold text-white">Qualificação</p>
          <p className="text-xs text-navy-100/50">
            {okCount}/{visibleItems.length} requisitos atendidos
            {result.qualified && " · completo"}
          </p>
          <p className="mt-1 text-xs text-navy-100/40">
            Gerar a proposta não exige este checklist. Ele continua valendo para
            concluir a qualificação e para o contrato.
          </p>
        </div>
        <div className="h-1.5 w-32 shrink-0 overflow-hidden rounded-full bg-white/5">
          <div
            className="h-full rounded-full bg-orange-400 transition-all"
            style={{ width: `${(okCount / visibleItems.length) * 100}%` }}
          />
        </div>
      </div>

      <DiagnosticoCard title="Checklist">
        <div className="space-y-2">
          {visibleItems.map((item) => {
            const ok = !result.missing.includes(item.field);
            return (
              <div key={item.field} className="flex items-center gap-2 text-sm">
                <span className={ok ? "text-emerald-400" : "text-navy-100/30"}>
                  {ok ? "✓" : "✗"}
                </span>
                <span className={ok ? "text-white" : "text-navy-100/60"}>
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>
        {!client && (
          <p className="mt-3 text-xs text-navy-100/40">
            Vincule um cliente a este negócio (botão &ldquo;Editar&rdquo;) pra
            iniciar a qualificação.
          </p>
        )}
        {client && !result.qualified && (
          <button
            type="button"
            onClick={() => setEditingClient(true)}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
          >
            Completar cadastro
          </button>
        )}
      </DiagnosticoCard>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!canConclude || concluding}
          onClick={handleConcludeQualification}
          title={
            canConclude
              ? undefined
              : "Complete o cadastro do cliente pra liberar esta ação."
          }
          className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {concluding ? "Concluindo..." : "Concluir Qualificação"}
        </button>
        <span className="text-xs text-navy-100/50">
          Move o negócio para a etapa Negociação.
        </span>
        {concludeError && (
          <span className="text-xs text-red-400">{concludeError}</span>
        )}
      </div>

      {editingClient && client && (
        <Modal
          title="Completar cadastro do cliente"
          onClose={() => setEditingClient(false)}
        >
          <ClienteForm
            initial={client}
            segments={[]}
            onSuccess={() => {
              setEditingClient(false);
              loadClient();
            }}
            onCancel={() => setEditingClient(false)}
          />
        </Modal>
      )}
    </div>
  );
}

function VisaoGeralTab({ deal }: { deal: DealDTO }) {
  const rows: { label: string; value: string | null }[] = [
    { label: "Origem", value: deal.source },
    { label: "Interesse (combo/serviço)", value: deal.interest },
    {
      label: "Orçamento mensal do lead",
      value: deal.budgetMonthly != null ? brl.format(deal.budgetMonthly) : null,
    },
    { label: "Próxima ação", value: deal.nextAction },
    { label: "Data da próxima ação", value: fmtDate(deal.nextActionAt) },
    { label: "Objeção principal", value: deal.objectionName ?? null },
    { label: "Motivo de perda", value: deal.lossReasonName ?? deal.lossReason },
    { label: "Criado em", value: fmtDate(deal.createdAt) },
  ];
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <AiSuggestionBox dealId={deal.id} />
      {rows
        .filter((r) => r.value)
        .map((r) => (
          <div key={r.label} className={fieldCls}>
            <p className={fieldLabelCls}>{r.label}</p>
            <p className={fieldValueCls}>{r.value}</p>
          </div>
        ))}
      {rows.every((r) => !r.value) && (
        <p className="text-sm text-navy-100/40">Sem informações adicionais.</p>
      )}
    </div>
  );
}

function ContatosTab({ deal }: { deal: DealDTO }) {
  const [contact, setContact] = useState<CrmContactDTO | null>(null);
  const [related, setRelated] = useState<CrmContactDTO[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      deal.contactId
        ? fetch(`/api/painel/crm/contatos/${deal.contactId}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => j?.contact ?? null)
        : Promise.resolve(null),
      deal.clientId
        ? fetch(`/api/painel/crm/contatos?clientId=${deal.clientId}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => j?.contacts ?? [])
        : Promise.resolve([]),
    ]).then(([c, list]) => {
      if (!active) return;
      setContact(c);
      setRelated(
        (list as CrmContactDTO[]).filter((x) => x.id !== deal.contactId),
      );
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [deal.contactId, deal.clientId]);

  if (loading) return <p className="text-sm text-navy-100/40">Carregando...</p>;

  return (
    <div className="space-y-4">
      {contact ? (
        <div className={fieldCls}>
          <p className="text-sm font-semibold text-white">{contact.name}</p>
          <div className="mt-2 grid grid-cols-1 gap-2 text-xs text-navy-100/60 sm:grid-cols-2">
            {contact.role && <p>Cargo: {contact.role}</p>}
            {contact.whatsapp && <p>WhatsApp: {contact.whatsapp}</p>}
            {contact.phone && <p>Telefone: {contact.phone}</p>}
            {contact.email && <p>E-mail: {contact.email}</p>}
            {contact.city && (
              <p>
                Cidade: {contact.city}
                {contact.state ? `/${contact.state}` : ""}
              </p>
            )}
            <p>
              Consentimento: {contact.consentGiven ? "Sim" : "Não registrado"}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-navy-100/40">
          Nenhum contato principal vinculado. Use &ldquo;Editar&rdquo; para
          vincular um.
        </p>
      )}

      {related.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-navy-100/40">
            Outros contatos desta empresa
          </p>
          <div className="space-y-2">
            {related.map((r) => (
              <div key={r.id} className={fieldCls}>
                <p className="text-sm text-white">{r.name}</p>
                <p className="text-xs text-navy-100/50">
                  {[r.role, r.whatsapp, r.email].filter(Boolean).join(" · ")}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TarefasTab({ deal }: { deal: DealDTO }) {
  const [tasks, setTasks] = useState<TaskDTO[]>([]);
  const { team } = useEquipe();
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [type, setType] = useState<TaskType>("FOLLOW_UP");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [saving, setSaving] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/painel/tarefas?dealId=${deal.id}`);
    if (res.ok) {
      const { board } = await res.json();
      const all = Object.values(board as Record<TaskStatus, TaskDTO[]>).flat();
      all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      setTasks(all);
    }
  }, [deal.id]);

  useEffect(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load]);

  async function createTask() {
    if (title.trim().length < 2) return;
    setSaving(true);
    try {
      const res = await fetch("/api/painel/tarefas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          type,
          dealId: deal.id,
          contactId: deal.contactId || undefined,
          clientId: deal.clientId || undefined,
          dueDate: dueDate || undefined,
          assigneeId: assigneeId || undefined,
          // PR12: atividade comercial do Deal — sempre COMMERCIAL, mesmo
          // quando o Deal já tem clientId (isso não vira operacional
          // automaticamente; ver auditoria PR12 §9).
          workContext: "COMMERCIAL",
        }),
      });
      if (res.ok) {
        setTitle("");
        setDueDate("");
        setAssigneeId("");
        setShowForm(false);
        await load();
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-sm text-navy-100/40">Carregando...</p>;

  const followUpAttempts = tasks.filter((t) => t.type === "FOLLOW_UP").length;

  return (
    <div className="space-y-3">
      {followUpAttempts > 0 && (
        <p className="text-xs text-navy-100/40">
          {followUpAttempts} tentativa{followUpAttempts === 1 ? "" : "s"} de
          follow-up registrada{followUpAttempts === 1 ? "" : "s"}.
        </p>
      )}
      {tasks.map((t) => (
        <div key={t.id} className={fieldCls}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-white">
                {t.title}
                <span className="ml-2 rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] text-navy-100/50">
                  {TASK_TYPE_LABELS[t.type]}
                </span>
              </p>
              <p className="text-xs text-navy-100/50">
                {TASK_STATUS_LABELS[t.status]}
                {t.assigneeName ? ` · ${t.assigneeName}` : ""}
                {t.dueDate ? ` · vence ${fmtDate(t.dueDate)}` : ""}
                {t.followUpResult
                  ? ` · ${FOLLOW_UP_RESULT_LABELS[t.followUpResult]}`
                  : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {t.status !== "DONE" &&
                t.dueDate &&
                new Date(t.dueDate) < new Date() && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] text-red-300">
                    <Clock className="h-3 w-3" />
                    Atrasada
                  </span>
                )}
              {t.type === "FOLLOW_UP" &&
                t.status !== "DONE" &&
                t.status !== "CANCELLED" && (
                  <button
                    type="button"
                    onClick={() =>
                      setCompletingId(completingId === t.id ? null : t.id)
                    }
                    className="rounded-lg border border-emerald-500/30 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/10"
                  >
                    Concluir follow-up
                  </button>
                )}
            </div>
          </div>
          {completingId === t.id && (
            <CompleteFollowUpForm
              taskId={t.id}
              onDone={() => {
                setCompletingId(null);
                load();
              }}
              onCancel={() => setCompletingId(null)}
            />
          )}
        </div>
      ))}
      {tasks.length === 0 && (
        <p className="text-sm text-navy-100/40">
          Nenhuma tarefa vinculada a este negócio.
        </p>
      )}

      {!showForm ? (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
          Nova atividade
        </button>
      ) : (
        <div className={fieldCls}>
          <input
            autoFocus
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
            placeholder="Título da atividade"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
              value={type}
              onChange={(e) => setType(e.target.value as TaskType)}
            >
              {TASK_TYPES.map((t) => (
                <option key={t} value={t} className="bg-navy-950">
                  {TASK_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <input
              type="date"
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <select
            className="mt-2 w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
          >
            <option value="" className="bg-navy-950">
              Sem responsável
            </option>
            {team.map((u) => (
              <option key={u.id} value={u.id} className="bg-navy-950">
                {u.name}
              </option>
            ))}
          </select>
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg px-3 py-1.5 text-xs text-navy-100/60 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving || title.trim().length < 2}
              onClick={createTask}
              className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {saving ? "Salvando..." : "Criar atividade"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function CompleteFollowUpForm({
  taskId,
  onDone,
  onCancel,
}: {
  taskId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [result, setResult] = useState<FollowUpResult | "">("");
  const [nextFollowUpAt, setNextFollowUpAt] = useState("");
  const [nextFollowUpNote, setNextFollowUpNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!result) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/tarefas/${taskId}/concluir-followup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            result,
            nextFollowUpAt: nextFollowUpAt || undefined,
            nextFollowUpNote: nextFollowUpNote || undefined,
          }),
        },
      );
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? "Erro ao concluir follow-up.");
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao concluir follow-up.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
      <select
        autoFocus
        className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none"
        value={result}
        onChange={(e) => setResult(e.target.value as FollowUpResult)}
      >
        <option value="" className="bg-navy-950">
          Qual foi o resultado?
        </option>
        {FOLLOW_UP_RESULTS.map((r) => (
          <option key={r} value={r} className="bg-navy-950">
            {FOLLOW_UP_RESULT_LABELS[r]}
          </option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <input
          type="date"
          className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none"
          value={nextFollowUpAt}
          onChange={(e) => setNextFollowUpAt(e.target.value)}
          title="Próximo follow-up (opcional)"
        />
        <input
          className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
          placeholder="Nota do próximo contato"
          value={nextFollowUpNote}
          onChange={(e) => setNextFollowUpNote(e.target.value)}
        />
      </div>
      <p className="text-[11px] text-navy-100/40">
        Informe a data acima para já agendar a próxima tentativa.
      </p>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-xs text-navy-100/60 hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={saving || !result}
          onClick={submit}
          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {saving ? "Salvando..." : "Confirmar"}
        </button>
      </div>
    </div>
  );
}

// Exportada (só isso) pra permitir teste de componente focado — hotfix
// final PR 8, item 6 (A/B): confirma que o botão [Renegociar] usa
// `isCurrent`, nunca `isCanonical` (bug corrigido no mesmo hotfix).
export function PropostasTab({
  deal,
  onDealChanged,
}: {
  deal: DealDTO;
  /** PR 8 — "Renegociar" move o Deal de etapa (fora do escopo desta aba,
   *  que só conhece Proposals); avisa o pai pra recarregar o Deal e o
   *  Kanban. */
  onDealChanged: () => void;
}) {
  const [proposals, setProposals] = useState<ProposalPanelDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [settingCurrentId, setSettingCurrentId] = useState<string | null>(null);
  const [setCurrentError, setSetCurrentError] = useState<string | null>(null);
  const [sendingEmailId, setSendingEmailId] = useState<string | null>(null);
  const [sendEmailError, setSendEmailError] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [renegotiatingId, setRenegotiatingId] = useState<string | null>(null);
  const [renegotiateError, setRenegotiateError] = useState<string | null>(null);

  const fetchProposals = useCallback(() => {
    return fetch(`/api/painel/propostas?dealId=${deal.id}&pageSize=100`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setProposals(j?.proposals ?? []));
  }, [deal.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchProposals().finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [fetchProposals]);

  async function handleSetCurrent(proposalId: string) {
    setSettingCurrentId(proposalId);
    setSetCurrentError(null);
    try {
      const res = await fetch(
        `/api/painel/propostas/${proposalId}/definir-atual`,
        { method: "POST" },
      );
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error ?? "Não foi possível definir como atual.");
      }
      await fetchProposals();
    } catch (err) {
      setSetCurrentError(
        err instanceof Error
          ? err.message
          : "Não foi possível definir como atual.",
      );
    } finally {
      setSettingCurrentId(null);
    }
  }

  // PR 7 — envia (1º envio) ou reenvia por e-mail (ver
  // lib/propostas.sendProposalByEmail). Mesmo idioma de busy-state
  // per-row de `handleSetCurrent` acima.
  async function handleSendEmail(proposalId: string) {
    setSendingEmailId(proposalId);
    setSendEmailError(null);
    try {
      const res = await fetch(
        `/api/painel/propostas/${proposalId}/enviar-email`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error ?? "Não foi possível enviar o e-mail.");
      }
      if (!data?.sent) {
        throw new Error(data?.error ?? "Não foi possível enviar o e-mail.");
      }
      await fetchProposals();
    } catch (err) {
      setSendEmailError(
        err instanceof Error
          ? err.message
          : "Não foi possível enviar o e-mail.",
      );
    } finally {
      setSendingEmailId(null);
    }
  }

  async function handleResendRegistration(proposalId: string) {
    setResendingId(proposalId);
    setResendNote(null);
    setSendEmailError(null);
    try {
      const res = await fetch(
        `/api/painel/propostas/${proposalId}/reenviar-cadastro`,
        { method: "POST" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        sent?: boolean;
        url?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Não foi possível reenviar o link.");
      }
      if (data?.url && !data.sent) {
        await navigator.clipboard.writeText(
          `${window.location.origin}${data.url}`,
        );
        setResendNote("Sem e-mail no contato. O link foi copiado.");
      } else {
        setResendNote("Link de cadastro reenviado.");
      }
    } catch (err) {
      setSendEmailError(
        err instanceof Error
          ? err.message
          : "Não foi possível reenviar o link.",
      );
    } finally {
      setResendingId(null);
    }
  }

  // PR 8 (item 2) — "Renegociar": só a partir da Proposal REJECTED
  // atual/canônica (ver `canonical` abaixo). Reabre o lado comercial sem
  // armar o contador automático de 7 dias (decisão humana deliberada, não
  // expiração) — ver lib/propostas.renegotiateRejectedProposal.
  async function handleRenegotiate(proposalId: string) {
    setRenegotiatingId(proposalId);
    setRenegotiateError(null);
    try {
      const res = await fetch(
        `/api/painel/propostas/${proposalId}/renegociar`,
        { method: "POST" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          data?.error ?? "Não foi possível iniciar a renegociação.",
        );
      }
      if (!data?.moved) {
        throw new Error(
          "Não foi possível mover o negócio para renegociação — ele pode estar numa etapa terminal (Ganho/Perdido) ou o pipeline não tem essa etapa configurada.",
        );
      }
      await fetchProposals();
      onDealChanged();
    } catch (err) {
      setRenegotiateError(
        err instanceof Error
          ? err.message
          : "Não foi possível iniciar a renegociação.",
      );
    } finally {
      setRenegotiatingId(null);
    }
  }

  if (loading) return <p className="text-sm text-navy-100/40">Carregando...</p>;
  if (proposals.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">
        Nenhuma proposta vinculada a este negócio ainda.
      </p>
    );
  }

  // "Definir como atual" (PR 6, decisão 9) só aparece em ambiguidade REAL —
  // 2+ propostas não-terminais (ou múltiplas ACCEPTED/COMPLETED legadas)
  // sem uma vencedora inequívoca. Com uma canônica clara, nenhum botão
  // aparece: a escolha nunca é feita manualmente quando pode ser derivada
  // com segurança. `getAmbiguityResolutionCandidates` é a MESMA função
  // usada pelo servidor (`setProposalAsCurrent`) — nunca duas regras
  // divergentes sobre quem pode resolver a ambiguidade (revisão final
  // #261, blocker 2): com 2+ ACCEPTED/COMPLETED legadas, só
  // ACCEPTED/COMPLETED são elegíveis; com ambiguidade entre DRAFT/SENT/
  // VIEWED, só essas.
  const { proposal: canonical, ambiguous } = deriveCanonicalProposal(proposals);
  const eligibleIds = new Set(
    getAmbiguityResolutionCandidates(proposals).map((p) => p.id),
  );

  return (
    <div className="space-y-2">
      {ambiguous && (
        <p className={`${fieldCls} text-xs text-amber-300`}>
          Este negócio tem mais de uma proposta candidata a &ldquo;atual&rdquo;
          — escolha qual é a comercial vigente.
        </p>
      )}
      {setCurrentError && (
        <p className="text-xs text-red-400">{setCurrentError}</p>
      )}
      {sendEmailError && (
        <p className="text-xs text-red-400">{sendEmailError}</p>
      )}
      {resendNote && <p className="text-xs text-emerald-300">{resendNote}</p>}
      {renegotiateError && (
        <p className="text-xs text-red-400">{renegotiateError}</p>
      )}
      {proposals.map((p) => {
        const isCanonical = canonical?.id === p.id;
        const canBeSetCurrent = eligibleIds.has(p.id);
        const canSendEmail =
          p.status === "DRAFT" || p.status === "SENT" || p.status === "VIEWED";
        return (
          <div
            key={p.id}
            className={`${fieldCls} flex items-center justify-between gap-3`}
          >
            <a
              href={`/dashboard/propostas/${p.id}`}
              className="flex-1 transition-colors hover:text-orange-300"
            >
              <p className="flex items-center gap-2 text-sm text-white">
                {p.title}
                {isCanonical && (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    Atual
                  </span>
                )}
              </p>
              <p className="text-xs text-navy-100/50">
                {p.journeyLabel ?? PROPOSAL_STATUS_LABELS[p.status]}
                {p.validUntil ? ` · válida até ${fmtDate(p.validUntil)}` : ""}
              </p>
            </a>
            <span className="text-sm font-medium text-emerald-300">
              {brl.format(p.total)}
            </span>
            {(p.journeyLabel === "Cadastro pendente" ||
              p.journeyLabel === "Pagamento confirmado") && (
              <button
                type="button"
                disabled={resendingId === p.id}
                onClick={() => handleResendRegistration(p.id)}
                className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-semibold text-blue-300 transition-colors hover:bg-blue-500/20 disabled:opacity-50"
              >
                {resendingId === p.id ? "..." : "Reenviar link"}
              </button>
            )}
            {canSendEmail && (
              <button
                type="button"
                disabled={sendingEmailId === p.id}
                onClick={() => handleSendEmail(p.id)}
                title={
                  p.clientEmail
                    ? `Enviar para ${p.clientEmail}`
                    : "Cliente sem e-mail cadastrado"
                }
                className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-semibold text-blue-300 transition-colors hover:bg-blue-500/20 disabled:opacity-50"
              >
                {sendingEmailId === p.id
                  ? "..."
                  : p.status === "DRAFT"
                    ? "Enviar e-mail"
                    : "Reenviar e-mail"}
              </button>
            )}
            {canBeSetCurrent && (
              <button
                type="button"
                disabled={settingCurrentId === p.id}
                onClick={() => handleSetCurrent(p.id)}
                className="rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs font-semibold text-orange-300 transition-colors hover:bg-orange-500/20 disabled:opacity-50"
              >
                {settingCurrentId === p.id ? "..." : "Definir como atual"}
              </button>
            )}
            {/* Hotfix final PR 8 (item 1): `isCanonical` (deriveCanonicalProposal)
                NUNCA inclui um status terminal como REJECTED por construção —
                `isCanonical && status==='REJECTED'` era sempre falso, o botão
                nunca aparecia. O estado persistido correto pra "esta é a
                proposta atual do Deal, mesmo rejeitada" é `isCurrent`. */}
            {p.isCurrent === true && p.status === "REJECTED" && (
              <button
                type="button"
                disabled={renegotiatingId === p.id}
                onClick={() => handleRenegotiate(p.id)}
                className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/20 disabled:opacity-50"
              >
                {renegotiatingId === p.id ? "..." : "Renegociar"}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function HistoricoTab({ dealId }: { dealId: string }) {
  const [events, setEvents] = useState<CommercialFlowEventDTO[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(`/api/painel/crm/${dealId}/timeline`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active) setEvents(j?.events ?? []);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [dealId]);

  if (loading) return <p className="text-sm text-navy-100/40">Carregando...</p>;
  if (events.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">Sem eventos registrados ainda.</p>
    );
  }

  return (
    <ol className="space-y-3 border-l border-white/10 pl-4">
      {events.map((e) => (
        <li key={e.id} className="relative">
          <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-orange-400" />
          <p className="text-sm text-white">{e.message}</p>
          <p className="text-xs text-navy-100/40">{fmtDateTime(e.createdAt)}</p>
        </li>
      ))}
    </ol>
  );
}
