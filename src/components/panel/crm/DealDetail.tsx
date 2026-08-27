"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import type { DealDTO } from "@/lib/crm/types";
import { DEAL_STAGE_LABELS, DEAL_TEMPERATURE_LABELS } from "@/lib/crm/types";
import type { CrmContactDTO } from "@/lib/crm/contacts/types";
import type {
  TaskDTO,
  TaskStatus,
  TaskType,
  FollowUpResult,
} from "@/lib/tarefas/types";
import {
  TASK_STATUS_LABELS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  FOLLOW_UP_RESULTS,
  FOLLOW_UP_RESULT_LABELS,
} from "@/lib/tarefas/types";
import type { ProposalDTO } from "@/lib/propostas/types";
import { PROPOSAL_STATUS_LABELS } from "@/lib/propostas/types";
import type { CommercialFlowEventDTO } from "@/lib/comercial/eventos";
import type { SpaceId } from "@/lib/spaces/config";
import { EnviarWhatsAppModal } from "./EnviarWhatsAppModal";
import { Modal } from "@/components/panel/Modal";
import { PropostaForm } from "@/components/panel/propostas/PropostaForm";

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
      const res = await fetch(`/api/painel/propostas?dealId=${dealId}`);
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
                        onClick={() => patchStage("LOST", { lossReasonId })}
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
                {tab === "propostas" && <PropostasTab deal={deal} />}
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
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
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
    Promise.all([
      load(),
      fetch("/api/painel/equipe")
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => setTeam(j?.team ?? [])),
    ]).finally(() => setLoading(false));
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

function PropostasTab({ deal }: { deal: DealDTO }) {
  const [proposals, setProposals] = useState<ProposalDTO[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(`/api/painel/propostas?dealId=${deal.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active) setProposals(j?.proposals ?? []);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [deal.id]);

  if (loading) return <p className="text-sm text-navy-100/40">Carregando...</p>;
  if (proposals.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">
        Nenhuma proposta vinculada a este negócio ainda.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {proposals.map((p) => (
        <a
          key={p.id}
          href={`/dashboard/propostas/${p.id}`}
          className={`${fieldCls} flex items-center justify-between gap-3 transition-colors hover:border-orange-400/40`}
        >
          <div>
            <p className="text-sm text-white">{p.title}</p>
            <p className="text-xs text-navy-100/50">
              {PROPOSAL_STATUS_LABELS[p.status]}
              {p.validUntil ? ` · válida até ${fmtDate(p.validUntil)}` : ""}
            </p>
          </div>
          <span className="text-sm font-medium text-emerald-300">
            {brl.format(p.total)}
          </span>
        </a>
      ))}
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
