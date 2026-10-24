"use client";

/**
 * Configurações → Provedores (PR 5A.8): o estado de cada provider white-label
 * e a fila de operações que a LeadForge precisa aplicar neles.
 *
 * A tela só MOSTRA e envia o que o operador sabe (quando fez, observação e, na
 * criação de conta, o id que ele recebeu do provider). Tudo o que decide —
 * se a operação ainda é necessária, tenant/espaço, permissão, unicidade do id,
 * status — é do backend. Nenhum segredo chega aqui: só "configurado: sim/não".
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, X } from "lucide-react";
import type {
  ProviderOperationList,
  ProviderOperationView,
} from "@backend/lib/provedores/operacao";
import type { ProviderOverview } from "@backend/lib/provedores/overview";

type View = "pending" | "history";

const KIND_LABEL: Record<ProviderOperationView["kind"], string> = {
  PROVISION: "Criar conta",
  SUSPEND: "Suspender conta",
  REACTIVATE: "Reativar conta",
  CANCEL: "Encerrar conta",
};

const CAPABILITY_LABEL: Record<string, string> = {
  PROVISION: "Criar",
  SUSPEND: "Suspender",
  REACTIVATE: "Reativar",
  CANCEL: "Encerrar",
  READ_STATUS: "Ler estado",
};

const MODE_LABEL: Record<ProviderOverview["mode"], string> = {
  API: "Automático (API)",
  MANUAL: "Manual",
  HYBRID: "Híbrido",
  NONE: "Sem operações",
};

const REASON_LABEL: Record<string, string> = {
  SUSPENDED: "Cliente suspenso por inadimplência",
  CANCELLED: "Cliente cancelado",
  ACTIVE: "Cliente com acesso",
  TRIAL: "Cliente em período de teste",
  AWAITING_PAYMENT: "Cliente aguardando pagamento",
  READ_ONLY: "Cliente em modo leitura",
  GRACE_PERIOD: "Cliente em carência",
};

const CANCEL_LABEL: Record<string, string> = {
  SYSTEM_STALE: "O ciclo de vida mudou e a operação deixou de ser necessária.",
  LINK_REMOVED: "O cliente ficou sem conta vinculada no provider.",
  BINDING_CHANGED: "O vínculo passou a apontar para outra conta.",
};

const MAX_ATTEMPTS = 5;
const NOTE_MAX = 500;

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

export function ProvedoresSettings() {
  const [providers, setProviders] = useState<ProviderOverview[] | null>(null);
  const [providersFailed, setProvidersFailed] = useState(false);
  const [view, setView] = useState<View>("pending");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ProviderOperationList | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [target, setTarget] = useState<{
    op: ProviderOperationView;
    mode: "confirm" | "resolve";
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadProviders = useCallback(async () => {
    try {
      const response = await fetch("/api/painel/provedores");
      if (response.status === 401 || response.status === 403) {
        setForbidden(true);
        return;
      }
      if (!response.ok) {
        setProvidersFailed(true);
        return;
      }
      const json = (await response.json()) as { providers: ProviderOverview[] };
      setProviders(json.providers);
      setProvidersFailed(false);
    } catch {
      setProvidersFailed(true);
    }
  }, []);

  const loadList = useCallback(async (nextView: View, nextPage: number) => {
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch(
        `/api/painel/provedores/operacoes?view=${nextView}&page=${nextPage}`,
      );
      if (response.status === 401 || response.status === 403) {
        setForbidden(true);
        return;
      }
      if (!response.ok) {
        setFailed(true);
        return;
      }
      setList((await response.json()) as ProviderOperationList);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);
  useEffect(() => {
    void loadList(view, page);
  }, [loadList, view, page]);

  if (forbidden) {
    return (
      <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-200">
        Somente administradores acessam os provedores.
      </p>
    );
  }

  function refresh() {
    void loadList(view, page);
    void loadProviders();
  }

  const totalPages = list
    ? Math.max(1, Math.ceil(list.total / list.pageSize))
    : 1;

  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-label="Provedores">
        <div>
          <h4 className="text-sm font-semibold text-white">Provedores</h4>
          <p className="text-xs text-navy-100/45">
            Sistemas externos revendidos sob a marca da LeadForge. O cliente
            nunca vê o nome do provedor.
          </p>
        </div>
        {providersFailed ? (
          <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-200">
            Não foi possível carregar os provedores.
          </p>
        ) : !providers ? (
          <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-navy-100/40">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando provedores...
          </div>
        ) : providers.length === 0 ? (
          <p className="rounded-xl border border-white/10 bg-navy-950/35 p-4 text-sm text-navy-100/50">
            Nenhum provedor cadastrado.
          </p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {providers.map((p) => (
              <ProviderCard key={p.platform} provider={p} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3" aria-label="Operações em provedores">
        <div>
          <h4 className="text-sm font-semibold text-white">Operações</h4>
          <p className="text-xs text-navy-100/45">
            O que a LeadForge precisa aplicar nos provedores. As automáticas são
            executadas sozinhas; as manuais esperam você fazer no provedor e
            confirmar aqui.
          </p>
        </div>

        {list && list.enabledPlatforms.length === 0 && (
          <p className="flex items-start gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Nenhum provedor está ligado: as operações estão em modo de prévia
              e nada é criado nem executado.
            </span>
          </p>
        )}

        <div
          className="flex gap-2"
          role="tablist"
          aria-label="Lista de operações"
        >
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
              onClick={() => {
                setView(key);
                setPage(1);
                setNotice(null);
              }}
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
            Carregando operações...
          </div>
        ) : failed || !list ? (
          <p className="rounded-lg border border-amber-400/20 bg-amber-500/10 p-3 text-sm text-amber-200">
            Não foi possível carregar as operações.
          </p>
        ) : list.items.length === 0 ? (
          <p className="rounded-xl border border-white/10 bg-navy-950/35 p-4 text-sm text-navy-100/50">
            {view === "pending"
              ? "Nenhuma operação pendente nos provedores."
              : "Nenhuma operação concluída ou cancelada ainda."}
          </p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {list.items.map((op) => (
              <OperationCard
                key={op.id}
                op={op}
                platformEnabled={list.enabledPlatforms.includes(op.platform)}
                onAct={(mode) => {
                  setNotice(null);
                  setTarget({ op, mode });
                }}
              />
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
      </section>

      {target && (
        <ActionDialog
          op={target.op}
          mode={target.mode}
          onClose={() => setTarget(null)}
          onDone={(message) => {
            setTarget(null);
            setNotice(message);
            refresh();
          }}
          onStale={refresh}
        />
      )}
    </div>
  );
}

function Badge({
  tone,
  children,
}: {
  tone: "amber" | "emerald" | "red" | "slate" | "sky";
  children: React.ReactNode;
}) {
  const classes = {
    amber: "bg-amber-500/15 text-amber-200",
    emerald: "bg-emerald-500/15 text-emerald-200",
    red: "bg-red-500/15 text-red-200",
    slate: "bg-white/10 text-navy-100/60",
    sky: "bg-sky-500/15 text-sky-200",
  }[tone];
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${classes}`}
    >
      {children}
    </span>
  );
}

function ProviderCard({ provider: p }: { provider: ProviderOverview }) {
  return (
    <li className="space-y-2 rounded-xl border border-white/10 bg-navy-950/35 p-3 text-xs text-navy-100/70">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-white">{p.displayName}</p>
          <p className="text-navy-100/50">{MODE_LABEL[p.mode]}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {p.legacyQueue ? (
            <Badge tone="sky">Fila própria (legado)</Badge>
          ) : p.enabled ? (
            <Badge tone="emerald">Ligado</Badge>
          ) : (
            <Badge tone="slate">Modo de prévia</Badge>
          )}
          {p.configured === null ? null : p.configured ? (
            <Badge tone="emerald">Configurado</Badge>
          ) : (
            <Badge tone="red">Não configurado</Badge>
          )}
        </div>
      </div>

      {p.capabilities.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label="Capacidades">
          {p.capabilities.map((c) => (
            <li
              key={c.capability}
              className="rounded-md border border-white/10 px-1.5 py-0.5"
            >
              {CAPABILITY_LABEL[c.capability] ?? c.capability} ·{" "}
              {c.execution === "API" ? "automático" : "manual"}
            </li>
          ))}
        </ul>
      )}

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
        <dt className="text-navy-100/45">Clientes vinculados</dt>
        <dd>{p.boundClients}</dd>
        <dt className="text-navy-100/45">Operações pendentes</dt>
        <dd>{p.pending}</dd>
        {!p.legacyQueue && (
          <>
            <dt className="text-navy-100/45">Escaladas ao operador</dt>
            <dd>{p.escalated}</dd>
            <dt className="text-navy-100/45">Resultado incerto</dt>
            <dd
              className={
                p.outcomeUnknown > 0 ? "font-semibold text-red-200" : ""
              }
            >
              {p.outcomeUnknown}
            </dd>
            <dt className="text-navy-100/45">Maior nº de tentativas</dt>
            <dd>{p.maxAttempts}</dd>
          </>
        )}
        <dt className="text-navy-100/45">Última ação</dt>
        <dd>
          {p.lastAction
            ? `${KIND_LABEL[p.lastAction.kind]} · ${formatDateTime(p.lastAction.at)}`
            : "—"}
        </dd>
      </dl>
      {p.legacyHint && (
        <p className="rounded-lg bg-white/5 p-2 text-navy-100/70">
          {p.legacyHint}
        </p>
      )}
    </li>
  );
}

function OperationCard({
  op,
  platformEnabled,
  onAct,
}: {
  op: ProviderOperationView;
  platformEnabled: boolean;
  onAct: (mode: "confirm" | "resolve") => void;
}) {
  const canConfirm =
    op.status === "PENDING" &&
    platformEnabled &&
    op.effectiveExecution === "MANUAL" &&
    !op.outcomeUnknown &&
    !op.inProgress;
  const canResolve =
    op.status === "PENDING" &&
    platformEnabled &&
    op.outcomeUnknown &&
    !op.inProgress;

  return (
    <li className="space-y-2 rounded-xl border border-white/10 bg-navy-950/35 p-3 text-xs text-navy-100/70">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-white">{op.clientName}</p>
          <p className="text-navy-100/50">{op.providerName}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {op.status === "PENDING" ? (
            <Badge tone="amber">Pendente</Badge>
          ) : op.status === "APPLIED" ? (
            <Badge tone="emerald">Aplicada</Badge>
          ) : (
            <Badge tone="slate">Cancelada</Badge>
          )}
          {op.outcomeUnknown && op.status === "PENDING" && (
            <Badge tone="red">Resultado incerto</Badge>
          )}
          {op.escalated && op.status === "PENDING" && (
            <Badge tone="red">Escalada ao operador</Badge>
          )}
          {op.inProgress && <Badge tone="sky">Em execução</Badge>}
        </div>
      </div>

      <p className="font-medium text-white">
        {KIND_LABEL[op.kind]} ·{" "}
        {op.effectiveExecution === "API" ? "automática" : "manual"}
      </p>
      {op.status === "PENDING" &&
        op.instruction &&
        op.effectiveExecution === "MANUAL" && (
          <p className="rounded-lg bg-white/5 p-2">{op.instruction}</p>
        )}

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
        <dt className="text-navy-100/45">Motivo</dt>
        <dd>{REASON_LABEL[op.reason] ?? op.reason}</dd>
        <dt className="text-navy-100/45">Solicitada em</dt>
        <dd>{formatDateTime(op.requestedAt)}</dd>
        {op.status === "PENDING" && op.executionMode === "API" && (
          <>
            <dt className="text-navy-100/45">Tentativas</dt>
            <dd>
              {op.attempts} de {MAX_ATTEMPTS}
              {op.lastErrorCode ? ` · ${op.lastErrorCode}` : ""}
            </dd>
            {op.nextAttemptAt && !op.escalated && (
              <>
                <dt className="text-navy-100/45">Próxima tentativa</dt>
                <dd>{formatDateTime(op.nextAttemptAt)}</dd>
              </>
            )}
          </>
        )}
        {op.status === "APPLIED" && (
          <>
            <dt className="text-navy-100/45">Aplicada em</dt>
            <dd>{formatDateTime(op.appliedAt)}</dd>
            <dt className="text-navy-100/45">Por</dt>
            <dd>{op.confirmedByName ?? "Automático"}</dd>
          </>
        )}
        {op.status === "CANCELLED" && (
          <>
            <dt className="text-navy-100/45">Cancelada em</dt>
            <dd>{formatDateTime(op.cancelledAt)}</dd>
            <dt className="text-navy-100/45">Motivo do cancelamento</dt>
            <dd>
              {op.cancelReason
                ? (CANCEL_LABEL[op.cancelReason] ?? op.cancelReason)
                : "—"}
            </dd>
          </>
        )}
      </dl>
      {op.note && (
        <p className="rounded-lg bg-white/5 p-2 text-navy-100/70">
          Observação: {op.note}
        </p>
      )}

      {canConfirm && (
        <button
          type="button"
          onClick={() => onAct("confirm")}
          className="w-full rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-400 sm:w-auto"
        >
          {op.kind === "PROVISION"
            ? "Informar conta criada"
            : "Confirmar que executei"}
        </button>
      )}
      {canResolve && (
        <button
          type="button"
          onClick={() => onAct("resolve")}
          className="w-full rounded-lg border border-red-400/40 px-3 py-2 text-sm font-semibold text-red-100 hover:bg-red-500/10 sm:w-auto"
        >
          Resolver resultado incerto
        </button>
      )}
    </li>
  );
}

function ActionDialog({
  op,
  mode,
  onClose,
  onDone,
  onStale,
}: {
  op: ProviderOperationView;
  mode: "confirm" | "resolve";
  onClose: () => void;
  onDone: (message: string) => void;
  onStale: () => void;
}) {
  const [now] = useState(() => new Date());
  const [appliedAt, setAppliedAt] = useState(() => toLocalInput(now));
  const [note, setNote] = useState("");
  const [externalRef, setExternalRef] = useState("");
  const [resolution, setResolution] = useState<"APPLIED" | "NOT_APPLIED">(
    "NOT_APPLIED",
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isResolve = mode === "resolve";
  const wasApplied = !isResolve || resolution === "APPLIED";
  const needsRef = op.kind === "PROVISION" && wasApplied;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const body: Record<string, unknown> = {};
    if (wasApplied) {
      const when = new Date(appliedAt);
      if (Number.isNaN(when.getTime())) {
        setError("Informe a data e a hora em que a operação foi executada.");
        return;
      }
      if (when.getTime() > Date.now()) {
        setError("A data da execução não pode ser futura.");
        return;
      }
      body.appliedAt = when.toISOString();
    }
    if (needsRef) {
      if (!externalRef.trim()) {
        setError("Informe o id da conta criada no provedor.");
        return;
      }
      body.externalRef = externalRef.trim();
    }
    if (note.trim()) body.note = note.trim();
    if (isResolve) body.resolution = resolution;

    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/painel/provedores/operacoes/${encodeURIComponent(op.id)}/${isResolve ? "resolver" : "confirmar"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (response.ok) {
        const json = (await response.json()) as { alreadyApplied?: boolean };
        onDone(
          json.alreadyApplied
            ? "Esta operação já estava registrada."
            : isResolve
              ? "Resultado registrado."
              : "Execução registrada.",
        );
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (response.status === 409) {
        setError(
          json?.error ??
            "Esta operação não é mais necessária. Atualize a lista.",
        );
        onStale();
      } else if (response.status === 401 || response.status === 403) {
        setError("Você não tem permissão para esta operação.");
      } else if (response.status === 400 && json?.error) {
        setError(json.error);
      } else {
        setError("Não foi possível registrar. Tente novamente.");
      }
    } catch {
      setError("Não foi possível registrar. Tente novamente.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="provider-op-title"
    >
      <form
        onSubmit={submit}
        className="max-h-[92vh] w-full space-y-4 overflow-y-auto rounded-t-2xl border border-white/10 bg-navy-900 p-4 sm:max-w-md sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <h5
            id="provider-op-title"
            className="text-sm font-semibold text-white"
          >
            {isResolve ? "Resolver resultado incerto" : "Confirmar execução"}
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
          <dd className="text-white">{op.clientName}</dd>
          <dt className="text-navy-100/45">Provedor</dt>
          <dd>{op.providerName}</dd>
          <dt className="text-navy-100/45">Operação</dt>
          <dd className="text-white">{KIND_LABEL[op.kind]}</dd>
          {op.externalRef && (
            <>
              <dt className="text-navy-100/45">Conta</dt>
              <dd className="break-all">{op.externalRef}</dd>
            </>
          )}
          <dt className="text-navy-100/45">Solicitada em</dt>
          <dd>{formatDateTime(op.requestedAt)}</dd>
        </dl>

        {isResolve && (
          <fieldset className="space-y-2 text-xs text-navy-100/70">
            <legend className="mb-1">
              Confira no provedor: a operação foi aplicada?
            </legend>
            {(
              [
                ["NOT_APPLIED", "Não foi aplicada — tentar de novo"],
                ["APPLIED", "Foi aplicada"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="resolution"
                  value={value}
                  checked={resolution === value}
                  onChange={() => setResolution(value)}
                />
                {label}
              </label>
            ))}
          </fieldset>
        )}

        {wasApplied && (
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
        )}

        {needsRef && (
          <label className="block space-y-1 text-xs text-navy-100/70">
            <span>Id da conta criada no provedor</span>
            <input
              type="text"
              required
              maxLength={120}
              autoComplete="off"
              value={externalRef}
              onChange={(e) => setExternalRef(e.target.value)}
              className={inputClass}
            />
          </label>
        )}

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
          Isto apenas registra o que foi feito no provedor. A LeadForge não
          executa nada por você.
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
            {isResolve ? "Registrar resultado" : "Confirmar"}
          </button>
        </div>
      </form>
    </div>
  );
}
