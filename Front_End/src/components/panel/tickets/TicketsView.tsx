"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Ticket as TicketIcon,
  Search,
  Link2,
  Copy,
  Check,
  ExternalLink,
  ListChecks,
  ListOrdered,
} from "lucide-react";
import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import {
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  TICKET_STATUS_STYLES,
  PRIORITY_STYLES,
  type TicketDTO,
  type TicketStats,
  type TicketStatus,
} from "@backend/lib/tickets/types";
import { getTicketForm, labelOf } from "@backend/lib/tickets/form-config";
import { TicketDetailModal } from "./TicketDetailModal";
import { TicketsQueueTab } from "./TicketsQueueTab";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import {
  SEARCH_DEBOUNCE_MS,
  isAbortError,
  useLatestRequest,
} from "@frontend/hooks/useLatestRequest";

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

export function TicketsView({
  space,
  isAdmin,
  publicPath,
}: {
  space: SpaceConfig;
  isAdmin: boolean;
  /** Caminho público do formulário neste domínio — o comercial do espaço
   *  (ex.: /ChamadosMyfamilybrasil) ou a rota canônica. `null` = abertura
   *  pública desabilitada para o espaço. */
  publicPath: string | null;
}) {
  const cfg = getTicketForm(space.id);
  const [tickets, setTickets] = useState<TicketDTO[]>([]);
  const [stats, setStats] = useState<TicketStats | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

  const [status, setStatus] = useState<TicketStatus | "">("");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<TicketDTO | null>(null);
  const [view, setView] = useState<"tickets" | "queue">("tickets");
  const [queueVersion, setQueueVersion] = useState(0);

  const [publicUrl, setPublicUrl] = useState("");
  const [copied, setCopied] = useState(false);

  // Link direto (?ticketId=...) — ex.: "Abrir chamado" na origem de um
  // projeto. Busca pela rota de detalhe, que escopa tenant/espaço no
  // servidor: id de outro espaço simplesmente não abre nada.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Drilldown dos Relatórios (?status=OPEN): só status conhecido vira filtro.
    const statusParam = params.get("status");
    if (TICKET_STATUSES.includes(statusParam as TicketStatus)) {
      setStatus(statusParam as TicketStatus);
    }
    const id = params.get("ticketId");
    if (!id) return;
    let active = true;
    fetch(`/api/painel/tickets/${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active && j?.ticket) setSelected(j.ticket);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Absoluta só na hora de exibir/copiar, a partir do domínio que a pessoa
  // está usando — assim o link copiado nunca aponta pro domínio errado.
  useEffect(() => {
    if (publicPath) setPublicUrl(`${window.location.origin}${publicPath}`);
  }, [publicPath]);

  // Feature-045.3: só a última busca vale (a anterior é cancelada).
  const nextSignal = useLatestRequest();
  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (q.trim()) params.set("q", q.trim());
      const res = await fetch(`/api/painel/tickets?${params.toString()}`, {
        signal: nextSignal(),
      });
      if (res.ok) {
        const j = await res.json();
        setTickets(j.tickets ?? []);
        setStats(j.stats ?? null);
      }
    } catch (error) {
      if (!isAbortError(error)) throw error;
    } finally {
      setLoading(false);
    }
  }, [status, q, nextSignal]);

  const openTicket = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/painel/tickets/${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const json = await res.json();
      if (json?.ticket) setSelected(json.ticket);
    } catch {
      // A própria aba mantém o erro de carregamento dela. Um detalhe que
      // deixou de estar acessível (inclusive por troca de Space) não abre.
    }
  }, []);

  const handleChanged = useCallback(() => {
    void fetchData();
    setQueueVersion((current) => current + 1);
  }, [fetchData]);

  // Recarrega ao mudar filtro (debounce no texto de busca).
  useEffect(() => {
    const id = setTimeout(fetchData, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [fetchData]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard indisponível */
    }
  };

  const kpis = [
    { label: "Ativos", value: stats?.active ?? 0, accent: "text-emerald-300" },
    { label: "Abertos", value: stats?.open ?? 0, accent: "text-sky-300" },
    {
      label: "Resolvidos",
      value: stats?.resolved ?? 0,
      accent: "text-navy-100/70",
    },
    { label: "Total", value: stats?.total ?? 0, accent: "text-white" },
  ];

  return (
    <PanelPage>
      <div className="mb-6 flex items-center gap-3">
        <TicketIcon className={`h-6 w-6 ${space.accent.text}`} />
        <div>
          <h1 className="text-2xl font-bold text-white">Tickets</h1>
          <p className="text-xs text-navy-100/50">
            Chamados abertos pela equipe e pela página pública.
          </p>
        </div>
      </div>

      {/* Link público de abertura — sempre no domínio do LeadForge. */}
      {publicPath && (
        <div className="mb-5 rounded-xl border border-white/10 bg-white/5 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
            <Link2 className="h-3.5 w-3.5" />
            Link público de abertura
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              readOnly
              value={publicUrl}
              className="w-full flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-navy-100/70"
              onFocus={(e) => e.currentTarget.select()}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={copyLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? "Copiado" : "Copiar"}
              </button>
              <a
                href={publicUrl || publicPath}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir
              </a>
            </div>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
          >
            <p className={`text-xl font-bold ${k.accent}`}>
              {loading ? "—" : k.value}
            </p>
            <p className="text-xs text-navy-100/50">{k.label}</p>
          </div>
        ))}
      </div>

      <div className="mb-4 flex gap-2 border-b border-white/10">
        <button
          type="button"
          onClick={() => setView("tickets")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
            view === "tickets"
              ? "border-emerald-400 text-white"
              : "border-transparent text-navy-100/50 hover:text-navy-100/80"
          }`}
        >
          <TicketIcon className="h-4 w-4" />
          Chamados
        </button>
        <button
          type="button"
          onClick={() => setView("queue")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
            view === "queue"
              ? "border-emerald-400 text-white"
              : "border-transparent text-navy-100/50 hover:text-navy-100/80"
          }`}
        >
          <ListOrdered className="h-4 w-4" />
          Fila
        </button>
      </div>

      {view === "tickets" ? (
        <>
          {/* Filtros */}
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              <FilterChip
                active={status === ""}
                onClick={() => setStatus("")}
                label="Todos"
              />
              {TICKET_STATUSES.map((s) => (
                <FilterChip
                  key={s}
                  active={status === s}
                  onClick={() => setStatus(s)}
                  label={TICKET_STATUS_LABELS[s]}
                />
              ))}
            </div>
            <div className="relative sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-100/30" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar código, nome, e-mail…"
                className="w-full rounded-lg border border-white/10 bg-navy-950/60 py-2 pl-9 pr-3 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40"
              />
            </div>
          </div>

          {/* Lista */}
          <div className="overflow-hidden rounded-xl border border-white/10">
            {loading ? (
              <div className="p-8 text-center text-sm text-navy-100/40">
                Carregando…
              </div>
            ) : tickets.length === 0 ? (
              <div className="p-12 text-center">
                <TicketIcon className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
                <p className="text-sm text-navy-100/50">
                  {status || q
                    ? "Nenhum chamado com esse filtro."
                    : "Nenhum chamado ainda."}
                </p>
                {publicPath && !status && !q && (
                  <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/30">
                    Compartilhe o link público acima para receber chamados.
                  </p>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                    <tr>
                      <th className="px-4 py-3 font-medium">Código</th>
                      <th className="px-4 py-3 font-medium">Solicitante</th>
                      <th className="px-4 py-3 font-medium">Tipo</th>
                      <th className="px-4 py-3 font-medium">Prioridade</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Tarefa</th>
                      <th className="px-4 py-3 font-medium">Aberto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map((t) => (
                      <tr
                        key={t.id}
                        onClick={() => setSelected(t)}
                        className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                      >
                        <td className="px-4 py-3 font-semibold text-white">
                          {t.code}
                        </td>
                        <td className="px-4 py-3">
                          <span className="block text-white">
                            {t.requesterName}
                          </span>
                          <span className="block text-[11px] text-navy-100/40">
                            {t.requesterEmail}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-navy-100/70">
                          {labelOf(cfg?.types ?? [], t.type)}
                          {t.category && (
                            <span className="block text-[11px] text-navy-100/30">
                              {labelOf(cfg?.categories ?? [], t.category)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PRIORITY_STYLES[t.priority]}`}
                          >
                            {PRIORITY_LABELS[t.priority]}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TICKET_STATUS_STYLES[t.status]}`}
                          >
                            {TICKET_STATUS_LABELS[t.status]}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {t.taskId ? (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] text-emerald-300"
                              title="Tem tarefa vinculada"
                            >
                              <ListChecks className="h-3.5 w-3.5" />
                              vinculada
                            </span>
                          ) : (
                            <span className="text-[11px] text-navy-100/30">
                              —
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-navy-100/50">
                          {fmtDate(t.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <TicketsQueueTab key={queueVersion} onSelect={openTicket} />
      )}

      {selected && (
        <TicketDetailModal
          ticket={selected}
          isAdmin={isAdmin}
          onClose={() => setSelected(null)}
          onChanged={handleChanged}
        />
      )}
    </PanelPage>
  );
}

function FilterChip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
        active
          ? "bg-white/15 text-white"
          : "bg-white/5 text-navy-100/60 hover:bg-white/10"
      }`}
    >
      {label}
    </button>
  );
}
