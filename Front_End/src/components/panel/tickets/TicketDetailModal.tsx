"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Loader2,
  Trash2,
  Mail,
  Phone,
  MapPin,
  Calendar,
  User,
  ListChecks,
  ArrowUpRight,
  Plus,
  FolderKanban,
  Building2,
} from "lucide-react";
import Link from "next/link";
import { Modal } from "@frontend/components/panel/Modal";
import { TriagemBlock } from "./TriagemBlock";
import { VinculoProjetoBlock } from "./VinculoProjetoBlock";
import { NovoProjetoModal } from "@frontend/components/panel/planejamentos/NovoProjetoModal";
import {
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "@backend/lib/tarefas/types";
import { fmtDuration } from "@backend/lib/tarefas/time";
import {
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  type TicketDetailDTO,
  type TicketDTO,
  type TicketStatus,
} from "@backend/lib/tickets/types";
import { getTicketForm, labelOf } from "@backend/lib/tickets/form-config";
import { TicketAttachments } from "./TicketAttachments";
import { OpeningEmailStatus } from "./OpeningEmailStatus";
import { QueueBlock } from "./QueueBlock";
import { TicketPriorityReclass } from "./TicketPriorityReclass";
import { ClosureBlock } from "./ClosureBlock";
import { TicketHistoryTab } from "./TicketHistoryTab";
import { TicketCommunicationTab } from "./TicketCommunicationTab";
import { TicketClientLinkEditor } from "./TicketClientLink";

/** onClose inerte enquanto um modal filho está aberto por cima. */
const ignoreClose = () => {};

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR");
}

export function TicketDetailModal({
  ticket,
  isAdmin,
  onClose,
  onChanged,
}: {
  ticket: TicketDTO;
  isAdmin: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const cfg = getTicketForm(ticket.space);
  const router = useRouter();
  // Cópia viva do chamado: a decisão de vínculo devolve o chamado atualizado
  // e é ela que destrava a triagem logo abaixo, sem fechar o modal.
  const [liveTicket, setLiveTicket] = useState<TicketDTO>(ticket);
  const [creatingProject, setCreatingProject] = useState(false);
  const [status, setStatus] = useState<TicketStatus>(ticket.status);
  const [internalNotes, setInternalNotes] = useState(
    ticket.internalNotes ?? "",
  );
  const [tab, setTab] = useState<"detalhes" | "historico" | "comunicacao">(
    "detalhes",
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tarefa vinculada — detalhe rico (nome/status/responsável/horas), buscado
  // à parte (a lista não traz isso, só `taskId`, pra não fazer N+1 até 300
  // linhas — ver getTicket em lib/tickets/repository.ts).
  const [detail, setDetail] = useState<TicketDetailDTO | null>(null);
  const [loadingTask, setLoadingTask] = useState(true);
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingTask(true);
    fetch(`/api/painel/tickets/${ticket.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active) setDetail(j?.ticket ?? null);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingTask(false);
      });
    return () => {
      active = false;
    };
  }, [ticket.id]);

  async function createTask() {
    setCreatingTask(true);
    setTaskError(null);
    try {
      const res = await fetch(`/api/painel/tickets/${ticket.id}/tarefa`, {
        method: "POST",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTaskError(j?.error || "Não foi possível criar a tarefa.");
        return;
      }
      setDetail((prev) =>
        prev ? { ...prev, taskId: j.ticket?.taskId ?? prev.taskId } : prev,
      );
      // Recarrega o detalhe completo pra trazer o resumo da tarefa recém-criada.
      const full = await fetch(`/api/painel/tickets/${ticket.id}`);
      if (full.ok) {
        const fj = await full.json();
        setDetail(fj.ticket ?? null);
      }
      onChanged();
    } catch {
      setTaskError("Falha de conexão.");
    } finally {
      setCreatingTask(false);
    }
  }

  const fieldCls =
    "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";
  const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

  const addr = [
    [ticket.address, ticket.addressNumber].filter(Boolean).join(", "),
    ticket.complement,
    [ticket.neighborhood, ticket.city, ticket.state]
      .filter(Boolean)
      .join(" · "),
    ticket.cep,
  ]
    .filter(Boolean)
    .join(" — ");

  /** Depois de uma decisão de encerramento, da triagem ou de trocar o
   *  cliente: o status do select precisa acompanhar o servidor, senão
   *  "Salvar" reenviaria o status antigo — e o card mostra o cliente novo. */
  async function reloadTicket() {
    const full = await fetch(`/api/painel/tickets/${ticket.id}`);
    if (full.ok) {
      const json = await full.json();
      if (json.ticket) {
        setDetail(json.ticket);
        setLiveTicket(json.ticket);
        setStatus(json.ticket.status);
      }
    }
    onChanged();
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/tickets/${ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          internalNotes,
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j?.error || "Não foi possível salvar.");
        return;
      }
      onChanged();
      onClose();
    } catch {
      setError("Falha de conexão.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm("Excluir este chamado? Ele sai da lista (soft delete)."))
      return;
    setDeleting(true);
    try {
      await fetch(`/api/painel/tickets/${ticket.id}`, { method: "DELETE" });
      onChanged();
      onClose();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      {/* Com o modal "Criar projeto" aberto por cima, este não fecha: o Esc
          (ouvido no documento pelos dois modais) deve fechar só o de cima. */}
      <Modal
        title={`Chamado ${ticket.code}`}
        onClose={creatingProject ? ignoreClose : onClose}
      >
        <div
          className="mb-4 flex gap-1 border-b border-white/10"
          role="tablist"
          aria-label="Seções do chamado"
        >
          {(
            [
              ["detalhes", "Detalhes"],
              ["historico", "Histórico"],
              ["comunicacao", "Comunicação"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                tab === key
                  ? "border-emerald-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-navy-100/80"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "historico" && <TicketHistoryTab ticketId={ticket.id} />}
        {tab === "comunicacao" && (
          <TicketCommunicationTab ticketId={ticket.id} />
        )}
        {/* Detalhes ficam montados (só escondidos) para não perder edição
            não salva ao alternar de aba. */}
        <div className="space-y-5" hidden={tab !== "detalhes"}>
          {/* Cabeçalho: assunto + sugestão de prioridade */}
          <div>
            <p className="text-base font-semibold text-white">
              {ticket.subject || labelOf(cfg?.types ?? [], ticket.type)}
            </p>
            <p className="mt-0.5 text-xs text-navy-100/50">
              {labelOf(cfg?.types ?? [], ticket.type)}
              {ticket.category
                ? ` · ${labelOf(cfg?.categories ?? [], ticket.category)}`
                : ""}{" "}
              · aberto em {fmtDateTime(ticket.createdAt)}
              {ticket.priorityRequested && (
                <>
                  {" "}
                  · prioridade sugerida:{" "}
                  <strong className="text-navy-100/70">
                    {PRIORITY_LABELS[ticket.priorityRequested]}
                  </strong>
                </>
              )}
            </p>
          </div>

          {/* Vínculo com projeto ANTES da triagem: enquanto o pedido do
            solicitante não for decidido, a triagem é recusada no backend. */}
          <VinculoProjetoBlock
            ticket={liveTicket}
            isAdmin={isAdmin}
            onDecided={(updated) => {
              setLiveTicket(updated);
              onChanged();
            }}
            onCreateProject={() => setCreatingProject(true)}
            canCreateProject={!detail?.originatedProject}
          />

          {/* Projeto ORIGINADO por este chamado — rastreabilidade, não
              vínculo de correção nem garantia. */}
          {detail?.originatedProject && (
            <div className="rounded-xl border border-white/10 bg-white/5 p-4">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
                <FolderKanban className="h-3.5 w-3.5" aria-hidden />
                Projeto originado
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-white">
                  {detail.originatedProject.name}
                </p>
                <Link
                  href={`/dashboard/planejamentos/${detail.originatedProject.id}`}
                  className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:text-emerald-200"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  Abrir projeto
                </Link>
              </div>
            </div>
          )}

          {detail?.projectWarranty && (
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-sm">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-emerald-200">
                Projeto em garantia
              </p>
              <p className="font-medium text-white">
                {detail.projectWarranty.projectName}
              </p>
              <p className="mt-1 text-xs text-navy-100/70">
                Início{" "}
                {new Date(detail.projectWarranty.startAt).toLocaleDateString(
                  "pt-BR",
                )}{" "}
                · fim previsto{" "}
                {new Date(detail.projectWarranty.endAt).toLocaleDateString(
                  "pt-BR",
                )}{" "}
                · {detail.projectWarranty.days} dias configurados
              </p>
              <p className="mt-1 text-[11px] text-navy-100/50">
                Só contexto: a triagem decide se é garantia não faturável ou
                trabalho faturável.
              </p>
            </div>
          )}

          {/* Triagem — a decisão que trava ou libera o resto, inclusive a
            execução da Task vinculada. */}
          <TriagemBlock
            attachments={detail?.attachments ?? []}
            key={liveTicket.projectLinkState}
            ticket={liveTicket}
            onTriaged={reloadTicket}
            canTriage={isAdmin}
          />

          {/* O aviso de abertura à equipe: saiu, falhou ou não tinha para
              quem ir — e o reenvio, quando há o que reenviar. */}
          <OpeningEmailStatus
            ticketId={ticket.id}
            state={detail?.openingEmail ?? null}
            canResend={isAdmin}
          />

          {detail?.queueBlock && (
            <QueueBlock
              block={detail.queueBlock}
              estimatedMinutes={detail.estimatedMinutes}
            />
          )}

          {detail && (
            <ClosureBlock
              ticketId={ticket.id}
              status={detail.status}
              cycles={detail.closureCycles ?? []}
              isAdmin={isAdmin}
              onDecided={reloadTicket}
            />
          )}

          {/* Dados do solicitante */}
          <div className="grid gap-2 rounded-lg border border-white/10 bg-white/5 p-3 text-sm">
            {detail?.client && (
              <Link
                href={`/dashboard/clientes/${detail.client.id}`}
                className="flex items-center gap-2 font-medium text-orange-300 hover:text-orange-200"
              >
                <Building2 className="h-3.5 w-3.5 text-navy-100/40" />
                Cliente: {detail.client.companyName}
              </Link>
            )}
            {/* Antes da triagem o cliente é escolhido no próprio formulário
                dela; depois, aqui — para o chamado que ficou sem cliente. */}
            {isAdmin &&
              detail &&
              liveTicket.triageState !== "PENDING_TRIAGE" && (
                <TicketClientLinkEditor
                  key={detail.client?.id ?? "sem-cliente"}
                  ticketId={ticket.id}
                  hasClient={Boolean(detail.client)}
                  fieldClassName={fieldCls}
                  onSaved={reloadTicket}
                />
              )}
            <p className="flex items-center gap-2 text-white">
              <User className="h-3.5 w-3.5 text-navy-100/40" />
              {ticket.requesterName}
            </p>
            <a
              href={`mailto:${ticket.requesterEmail}`}
              className="flex items-center gap-2 text-emerald-300 hover:text-emerald-200"
            >
              <Mail className="h-3.5 w-3.5 text-navy-100/40" />
              {ticket.requesterEmail}
            </a>
            {ticket.requesterPhone && (
              <p className="flex items-center gap-2 text-navy-100/70">
                <Phone className="h-3.5 w-3.5 text-navy-100/40" />
                {ticket.requesterPhone}
              </p>
            )}
            {ticket.desiredDate && (
              <p className="flex items-center gap-2 text-navy-100/70">
                <Calendar className="h-3.5 w-3.5 text-navy-100/40" />
                Prazo desejado: {fmtDate(ticket.desiredDate)}
              </p>
            )}
            {addr && (
              <p className="flex items-start gap-2 text-navy-100/70">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-100/40" />
                {addr}
              </p>
            )}
          </div>

          {/* Tarefas vinculadas */}
          <div className="rounded-lg border border-white/10 bg-white/5 p-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
              <ListChecks className="h-3.5 w-3.5" />
              Tarefas vinculadas
            </p>
            {loadingTask ? (
              <p className="text-sm text-navy-100/40">Carregando…</p>
            ) : (detail?.tasks?.length ?? 0) > 0 || detail?.task ? (
              <div className="space-y-3">
                {(detail?.tasks?.length
                  ? detail.tasks
                  : detail?.task
                    ? [detail.task]
                    : []
                ).map((tk) => (
                  <div
                    key={tk.id}
                    className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">
                        {tk.title}
                      </p>
                      <p className="text-xs text-navy-100/50">
                        {TASK_STATUS_LABELS[tk.status]} ·{" "}
                        {tk.assigneeName ?? "sem responsável"} ·{" "}
                        {fmtDuration(tk.trackedSeconds)} executadas
                      </p>
                    </div>
                    <a
                      href={`/dashboard/tarefas?taskId=${tk.id}`}
                      className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 sm:self-auto"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      Abrir tarefa
                    </a>
                  </div>
                ))}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={createTask}
                    disabled={creatingTask}
                    className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
                  >
                    {creatingTask ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Nova tarefa
                  </button>
                )}
                <p className="text-xs text-navy-100/40">
                  Com todas as tarefas concluídas, o solicitante recebe o
                  parecer e confirma a conclusão ou pede correção. Tarefa
                  concluída não encerra o chamado.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-navy-100/50">
                  Chamado legado, sem tarefa vinculada ainda.
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={createTask}
                    disabled={creatingTask}
                    className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50 sm:self-auto"
                  >
                    {creatingTask ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Criar tarefa
                  </button>
                )}
              </div>
            )}
            {taskError && (
              <p className="mt-2 text-xs text-red-300">{taskError}</p>
            )}
          </div>

          {/* Descrição */}
          {ticket.description && (
            <div>
              <p className={labelCls}>Descrição</p>
              <p className="whitespace-pre-wrap rounded-lg border border-white/10 bg-navy-950/40 p-3 text-sm text-navy-100/80">
                {ticket.description}
              </p>
            </div>
          )}

          {/* Anexos — a MESMA lista que aparece junto da triagem, pelo
              mesmo componente. Ver TicketAttachments. */}
          {detail?.attachments && (
            <TicketAttachments
              ticketId={ticket.id}
              attachments={detail.attachments}
            />
          )}

          {/* Triagem */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Status</label>
              <select
                className={fieldCls}
                value={status}
                onChange={(e) => setStatus(e.target.value as TicketStatus)}
              >
                {/* CLOSED só pelo fluxo de encerramento: aparece apenas
                    como valor atual, nunca como escolha. */}
                {TICKET_STATUSES.filter(
                  (s) => s !== "CLOSED" || status === "CLOSED",
                ).map((s) => (
                  <option key={s} value={s} disabled={s === "CLOSED"}>
                    {TICKET_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <TicketPriorityReclass
              ticket={liveTicket}
              canReclassify={isAdmin}
              onReclassified={async (updated) => {
                setLiveTicket(updated);
                setDetail((current) =>
                  current ? { ...current, ...updated } : current,
                );
                const full = await fetch(`/api/painel/tickets/${ticket.id}`);
                if (full.ok) {
                  const json = await full.json();
                  setDetail(json.ticket ?? null);
                }
                onChanged();
              }}
            />
          </div>

          <div>
            <label className={labelCls}>
              Anotações internas (não vão ao solicitante)
            </label>
            <textarea
              className={`${fieldCls} min-h-[72px] resize-y`}
              value={internalNotes}
              maxLength={4000}
              onChange={(e) => setInternalNotes(e.target.value)}
              placeholder="Diagnóstico, encaminhamento, próximo passo…"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={remove}
              disabled={deleting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Salvar
              </button>
            </div>
          </div>
        </div>
      </Modal>

      {creatingProject && (
        <NovoProjetoModal
          initial={{
            name: liveTicket.subject ?? liveTicket.projectReference ?? "",
            objective: liveTicket.description ?? "",
            ticketId: liveTicket.id,
            ticketCode: liveTicket.code,
          }}
          onClose={() => setCreatingProject(false)}
          onCreated={(id) => {
            setCreatingProject(false);
            router.push(`/dashboard/planejamentos/${id}`);
          }}
        />
      )}
    </>
  );
}
