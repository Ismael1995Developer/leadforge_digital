"use client";

/**
 * Ações manuais na Bolten (PR 4B.2): o que o operador precisa fazer na Área do
 * Parceiro e o histórico do que já foi confirmado.
 *
 * A LeadForge NÃO executa nada na Bolten — por isso não há "Desativar" nem
 * "Reativar" aqui: o único botão registra que o operador JÁ executou. Não há
 * cancelamento manual; cancelar é sempre decisão do sistema.
 *
 * Tudo o que decide (necessidade da ação, data válida, permissão) é do
 * backend; a tela só mostra e envia `appliedAt` e `note`.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, X } from "lucide-react";
import type {
  BoltenActionList,
  BoltenActionView,
} from "@backend/lib/bolten-acoes/operacao";
import type { BoltenRolloutPreview } from "@backend/lib/bolten-acoes/rollout";

type View = "pending" | "history";

const ACTION_LABEL: Record<BoltenActionView["action"], string> = {
  DEACTIVATE_PROJECT: "Desativar projeto na Bolten",
  REACTIVATE_PROJECT: "Reativar projeto na Bolten",
};

const REASON_LABEL: Record<string, string> = {
  SUSPENDED: "Cliente suspenso por inadimplência",
  CANCELLED: "Cliente cancelado",
  ACTIVE: "Cliente voltou a ter acesso",
  TRIAL: "Cliente em período de teste",
  AWAITING_PAYMENT: "Cliente aguardando pagamento",
  READ_ONLY: "Cliente em modo leitura",
  DELINQUENT: "Cliente com pagamento em atraso",
};

const CANCEL_LABEL: Record<string, string> = {
  SYSTEM_STALE: "O ciclo de vida mudou e a ação deixou de ser necessária.",
  LINK_REMOVED: "O cliente ficou sem projeto Bolten vinculado.",
  PROJECT_CHANGED: "O vínculo passou a apontar para outro projeto.",
};

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Valor para `<input type="datetime-local">` no horário local do navegador. */
function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const inputClass =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white outline-none focus:border-orange-400/60";

export function BoltenActionsPanel() {
  const [view, setView] = useState<View>("pending");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<BoltenActionList | null>(null);
  const [preview, setPreview] = useState<BoltenRolloutPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [target, setTarget] = useState<BoltenActionView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (nextView: View, nextPage: number) => {
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch(
        `/api/painel/bolten-acoes?view=${nextView}&page=${nextPage}`,
      );
      if (response.status === 401 || response.status === 403) {
        setForbidden(true);
        return;
      }
      if (!response.ok) {
        setFailed(true);
        return;
      }
      setList((await response.json()) as BoltenActionList);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(view, page);
  }, [load, view, page]);

  // Depois do cutover (5B.1.3) esta fila é só histórico: a operação do Bolten
  // acontece em Configurações → Provedores.
  const historyOnly = list?.queueMode === "framework";
  // Em modo de prévia a tela mostra o que a primeira rodada abriria.
  const previewMode = list !== null && !list.enabled && !historyOnly;
  useEffect(() => {
    if (!previewMode) return;
    fetch("/api/painel/bolten-acoes/previsao")
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => setPreview(json?.preview ?? null))
      .catch(() => setPreview(null));
  }, [previewMode]);

  if (forbidden) return null;

  function switchView(next: View) {
    setView(next);
    setPage(1);
    setNotice(null);
  }

  const totalPages = list
    ? Math.max(1, Math.ceil(list.total / list.pageSize))
    : 1;

  return (
    <section className="space-y-3" aria-label="Ações Bolten">
      <div>
        <h4 className="text-sm font-semibold text-white">Ações Bolten</h4>
        <p className="text-xs text-navy-100/45">
          {historyOnly
            ? "Histórico das ações registradas antes da migração para a tela de Provedores."
            : "Execute a ação na Área do Parceiro da Bolten e, depois, confirme aqui para registrar quando foi feita."}
        </p>
      </div>

      {historyOnly && (
        <p
          role="status"
          className="flex items-start gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/10 p-3 text-xs text-sky-100"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            A fila do Bolten agora é operada em Configurações → Provedores. Esta
            lista é só histórico: nada novo nasce aqui e nada pode ser
            confirmado.
          </span>
        </p>
      )}

      {previewMode && (
        <div className="space-y-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
          <p className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>As ações Bolten ainda estão em modo de prévia.</span>
          </p>
          {preview ? (
            <p className="pl-5">
              {preview.linkedOff} cliente(s) vinculado(s) suspenso(s) ou
              cancelado(s) — {preview.wouldCreate.DEACTIVATE_PROJECT}{" "}
              desativação(ões) e {preview.wouldCreate.REACTIVATE_PROJECT}{" "}
              reativação(ões) seriam abertas na primeira rodada.
            </p>
          ) : null}
          {preview && preview.items.length > 0 && (
            <ul className="space-y-0.5 pl-5 text-amber-100/80">
              {preview.items.slice(0, 10).map((item) => (
                <li key={item.clientId}>
                  {item.clientName}
                  {item.projectName ? ` — ${item.projectName}` : ""}:{" "}
                  {item.create
                    ? ACTION_LABEL[item.create]
                    : "cancelaria pendência antiga"}
                </li>
              ))}
              {preview.items.length > 10 && (
                <li>… e mais {preview.items.length - 10}.</li>
              )}
            </ul>
          )}
        </div>
      )}

      <div className="flex gap-2" role="tablist" aria-label="Lista de ações">
        {(
          [
            ["pending", "Pendentes", list?.pendingTotal],
            ["history", "Histórico", list?.historyTotal],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => switchView(key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              view === key
                ? "bg-orange-500 text-white"
                : "border border-white/10 text-navy-100/70 hover:bg-white/5"
            }`}
          >
            {label}
            {count !== undefined ? ` (${count})` : ""}
          </button>
        ))}
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-400/20 bg-emerald-500/10 p-3 text-sm text-emerald-200"
        >
          {notice}
        </p>
      )}

      {loading && !list ? (
        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-navy-100/40">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando ações Bolten...
        </div>
      ) : failed || !list ? (
        <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-200">
          Não foi possível carregar as ações Bolten.
        </p>
      ) : list.items.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-navy-950/35 p-4 text-sm text-navy-100/50">
          {view === "pending"
            ? "Nenhuma ação pendente na Bolten."
            : "Nenhuma ação confirmada ou cancelada ainda."}
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {list.items.map((item) => (
            <li
              key={item.id}
              className="space-y-2 rounded-xl border border-white/10 bg-navy-950/35 p-3 text-xs text-navy-100/70"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-white">
                    {item.clientName}
                  </p>
                  <p className="text-navy-100/50">
                    {item.projectName ?? "Projeto"} · {item.externalProjectId}
                  </p>
                </div>
                <StatusBadge status={item.status} />
              </div>
              <p className="font-medium text-white">
                {ACTION_LABEL[item.action]}
              </p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                <dt className="text-navy-100/45">Motivo</dt>
                <dd>{REASON_LABEL[item.reason] ?? item.reason}</dd>
                <dt className="text-navy-100/45">Solicitado em</dt>
                <dd>{formatDateTime(item.requestedAt)}</dd>
                {item.status === "APPLIED" && (
                  <>
                    <dt className="text-navy-100/45">Executado em</dt>
                    <dd>{formatDateTime(item.appliedAt)}</dd>
                    <dt className="text-navy-100/45">Confirmado em</dt>
                    <dd>{formatDateTime(item.confirmedAt)}</dd>
                    <dt className="text-navy-100/45">Confirmado por</dt>
                    <dd>{item.confirmedByName ?? "—"}</dd>
                  </>
                )}
                {item.status === "CANCELLED" && (
                  <>
                    <dt className="text-navy-100/45">Cancelada em</dt>
                    <dd>{formatDateTime(item.cancelledAt)}</dd>
                    <dt className="text-navy-100/45">Motivo do cancelamento</dt>
                    <dd>
                      {item.cancelReason
                        ? (CANCEL_LABEL[item.cancelReason] ?? item.cancelReason)
                        : "—"}
                    </dd>
                  </>
                )}
              </dl>
              {item.note && (
                <p className="rounded-lg bg-white/5 p-2 text-navy-100/70">
                  Observação: {item.note}
                </p>
              )}
              {item.status === "PENDING" && list.enabled && (
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setTarget(item);
                  }}
                  className="w-full rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-400 sm:w-auto"
                >
                  Confirmar que executei na Bolten
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {list && totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-navy-100/60">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-white/10 px-3 py-1.5 disabled:opacity-40"
          >
            Anterior
          </button>
          <span>
            Página {page} de {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-white/10 px-3 py-1.5 disabled:opacity-40"
          >
            Próxima
          </button>
        </div>
      )}

      {target && (
        <ConfirmDialog
          action={target}
          onClose={() => setTarget(null)}
          onDone={(message) => {
            setTarget(null);
            setNotice(message);
            void load(view, page);
          }}
          onStale={() => void load(view, page)}
        />
      )}
    </section>
  );
}

function StatusBadge({ status }: { status: BoltenActionView["status"] }) {
  const tone =
    status === "PENDING"
      ? "bg-amber-500/15 text-amber-200"
      : status === "APPLIED"
        ? "bg-emerald-500/15 text-emerald-200"
        : "bg-white/10 text-navy-100/60";
  const label =
    status === "PENDING"
      ? "Pendente"
      : status === "APPLIED"
        ? "Executada"
        : "Cancelada";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}
    >
      {label}
    </span>
  );
}

const NOTE_MAX = 500;

function ConfirmDialog({
  action,
  onClose,
  onDone,
  onStale,
}: {
  action: BoltenActionView;
  onClose: () => void;
  onDone: (message: string) => void;
  onStale: () => void;
}) {
  const [now] = useState(() => new Date());
  const [appliedAt, setAppliedAt] = useState(() => toLocalInput(now));
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const when = new Date(appliedAt);
    if (Number.isNaN(when.getTime())) {
      setError("Informe a data e a hora em que a ação foi executada.");
      return;
    }
    if (when.getTime() > Date.now()) {
      setError("A data da execução não pode ser futura.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/painel/bolten-acoes/${encodeURIComponent(action.id)}/confirmar`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            appliedAt: when.toISOString(),
            ...(note.trim() ? { note: note.trim() } : {}),
          }),
        },
      );
      if (response.ok) {
        const json = (await response.json()) as { alreadyApplied?: boolean };
        onDone(
          json.alreadyApplied
            ? "Esta ação já estava confirmada."
            : "Execução registrada.",
        );
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (response.status === 409) {
        setError(
          json?.error ?? "Esta ação não é mais necessária. Atualize a lista.",
        );
        onStale();
      } else if (response.status === 401 || response.status === 403) {
        setError("Você não tem permissão para confirmar esta ação.");
      } else if (response.status === 400 && json?.error) {
        setError(json.error);
      } else {
        setError("Não foi possível registrar a execução. Tente novamente.");
      }
    } catch {
      setError("Não foi possível registrar a execução. Tente novamente.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bolten-confirm-title"
    >
      <form
        onSubmit={submit}
        className="max-h-[92vh] w-full space-y-4 overflow-y-auto rounded-t-2xl border border-white/10 bg-navy-900 p-4 sm:max-w-md sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <h5
            id="bolten-confirm-title"
            className="text-sm font-semibold text-white"
          >
            Confirmar execução na Bolten
          </h5>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="text-navy-100/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-xs text-navy-100/70">
          <dt className="text-navy-100/45">Cliente</dt>
          <dd className="text-white">{action.clientName}</dd>
          <dt className="text-navy-100/45">Projeto</dt>
          <dd>{action.projectName ?? "—"}</dd>
          <dt className="text-navy-100/45">ID do projeto</dt>
          <dd className="break-all">{action.externalProjectId}</dd>
          <dt className="text-navy-100/45">Ação</dt>
          <dd className="text-white">{ACTION_LABEL[action.action]}</dd>
          <dt className="text-navy-100/45">Solicitada em</dt>
          <dd>{formatDateTime(action.requestedAt)}</dd>
        </dl>

        <label className="block space-y-1 text-xs text-navy-100/70">
          <span>Executada em</span>
          <input
            type="datetime-local"
            required
            value={appliedAt}
            max={toLocalInput(now)}
            onChange={(e) => setAppliedAt(e.target.value)}
            className={inputClass}
          />
        </label>

        <label className="block space-y-1 text-xs text-navy-100/70">
          <span>Observação (opcional)</span>
          <textarea
            value={note}
            maxLength={NOTE_MAX}
            rows={3}
            onChange={(e) => setNote(e.target.value)}
            className={inputClass}
          />
          <span className="block text-right text-[11px] text-navy-100/40">
            {note.length}/{NOTE_MAX}
          </span>
        </label>

        <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-xs text-amber-100">
          Esta confirmação apenas registra uma ação executada manualmente na
          Bolten.
        </p>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-400/20 bg-red-500/10 p-2 text-xs text-red-200"
          >
            {error}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Fechar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Confirmar que executei na Bolten
          </button>
        </div>
      </form>
    </div>
  );
}
