"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  BadgeDollarSign,
  CheckCircle2,
  Clock,
  Eye,
  ListChecks,
  Loader2,
  Mail,
  MessageSquareText,
  Printer,
  Settings2,
  Star,
  Timer,
} from "lucide-react";
import type {
  TicketTimelineItem,
  TimelineCategory,
  TimelineDetail,
} from "@backend/lib/tickets/timeline";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { fmtMoneyCents } from "@backend/lib/relatorios/snapshot";

type FilterKey =
  | "all"
  | "atendimento"
  | "tasks"
  | "comunicacao"
  | "sla"
  | "financeiro"
  | "encerramento";

const FILTERS: Array<{
  key: FilterKey;
  label: string;
  categories: TimelineCategory[] | null;
}> = [
  { key: "all", label: "Todos", categories: null },
  {
    key: "atendimento",
    label: "Atendimento",
    categories: ["STATUS", "TRIAGE", "APPROVAL"],
  },
  { key: "tasks", label: "Tasks", categories: ["TASK"] },
  { key: "comunicacao", label: "Comunicação", categories: ["COMMUNICATION"] },
  { key: "sla", label: "SLA", categories: ["SLA"] },
  { key: "financeiro", label: "Financeiro", categories: ["FINANCE"] },
  {
    key: "encerramento",
    label: "Encerramento",
    categories: ["CLOSURE", "FEEDBACK"],
  },
];

const CATEGORY_STYLE: Record<
  TimelineCategory,
  { icon: typeof Activity; dot: string; label: string }
> = {
  STATUS: { icon: Activity, dot: "bg-sky-400", label: "Status" },
  TRIAGE: { icon: Settings2, dot: "bg-violet-400", label: "Triagem" },
  SLA: { icon: Timer, dot: "bg-amber-400", label: "SLA" },
  TASK: { icon: ListChecks, dot: "bg-emerald-400", label: "Tarefa" },
  APPROVAL: { icon: CheckCircle2, dot: "bg-teal-400", label: "Aprovação" },
  COMMUNICATION: { icon: Mail, dot: "bg-blue-400", label: "Comunicação" },
  FINANCE: { icon: BadgeDollarSign, dot: "bg-lime-400", label: "Financeiro" },
  CLOSURE: {
    icon: MessageSquareText,
    dot: "bg-orange-400",
    label: "Encerramento",
  },
  FEEDBACK: { icon: Star, dot: "bg-yellow-400", label: "Avaliação" },
  SYSTEM: { icon: Clock, dot: "bg-navy-100/40", label: "Sistema" },
};

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTimelineDetail(d: TimelineDetail): string {
  switch (d.kind) {
    case "datetime":
      return fmtDateTime(String(d.value));
    case "money":
      return fmtMoneyCents(Number(d.value));
    case "seconds":
      return fmtDuration(Number(d.value));
    default:
      return String(d.value);
  }
}

export function filterTimeline(
  items: TicketTimelineItem[],
  key: FilterKey,
): TicketTimelineItem[] {
  const f = FILTERS.find((x) => x.key === key);
  if (!f?.categories) return items;
  const set = new Set(f.categories);
  return items.filter((i) => set.has(i.category));
}

export function TicketHistoryTab({ ticketId }: { ticketId: string }) {
  const [view, setView] = useState<"team" | "requester">("team");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [items, setItems] = useState<TicketTimelineItem[] | null>(null);
  const [canSeeFinance, setCanSeeFinance] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setItems(null);
    setError(null);
    const qs = view === "requester" ? "?view=requester" : "";
    fetch(`/api/painel/tickets/${ticketId}/historico${qs}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!active) return;
        if (!r.ok) {
          setError(j?.error || "Não foi possível carregar o histórico.");
          return;
        }
        setItems(j.items ?? []);
        setCanSeeFinance(Boolean(j.canSeeFinance));
      })
      .catch(() => {
        if (active) setError("Falha de conexão.");
      });
    return () => {
      active = false;
    };
  }, [ticketId, view]);

  const visibleFilters = FILTERS.filter(
    (f) => f.key !== "financeiro" || (view === "team" && canSeeFinance),
  );
  const shown = useMemo(
    () => (items ? filterTimeline(items, filter) : []),
    [items, filter],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex flex-wrap gap-1.5"
          role="tablist"
          aria-label="Filtrar histórico"
        >
          {visibleFilters.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                filter === f.key
                  ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-200"
                  : "border-white/10 text-navy-100/60 hover:bg-white/5"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setView((v) => (v === "team" ? "requester" : "team"));
              setFilter("all");
            }}
            aria-pressed={view === "requester"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 hover:bg-white/5"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden />
            {view === "requester"
              ? "Ver visão da equipe"
              : "Ver como o solicitante"}
          </button>
          <Link
            href={`/dashboard/tickets/${ticketId}/relatorio`}
            target="_blank"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 hover:bg-white/5"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden />
            Relatório
          </Link>
        </div>
      </div>

      {view === "requester" && (
        <p className="rounded-lg border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          Pré-visualização: só o que o solicitante pode ver — sem valores,
          autores, notas internas nem justificativas internas.
        </p>
      )}

      {error ? (
        <p className="text-sm text-red-300">{error}</p>
      ) : items === null ? (
        <p className="flex items-center gap-2 text-sm text-navy-100/50">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Carregando
          histórico…
        </p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-navy-100/50">
          Nenhum registro nesta categoria.
        </p>
      ) : (
        <ol
          className="relative ml-2 border-l border-white/10"
          aria-label="Histórico do chamado"
        >
          {shown.map((item) => {
            const style = CATEGORY_STYLE[item.category];
            const Icon = style.icon;
            return (
              <li key={item.id} className="relative mb-4 pl-5 last:mb-0">
                <span
                  className={`absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ${style.dot}`}
                  aria-hidden
                />
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <p className="flex items-center gap-1.5 text-sm font-medium text-white">
                    <Icon
                      className="h-3.5 w-3.5 text-navy-100/50"
                      aria-hidden
                    />
                    {item.title}
                  </p>
                  <span className="text-[11px] text-navy-100/40">
                    {fmtDateTime(item.occurredAt)}
                    {item.actor ? ` · ${item.actor}` : ""}
                    {view === "team" && item.visibility === "INTERNAL"
                      ? " · interno"
                      : ""}
                  </span>
                </div>
                {item.description && (
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-navy-100/70">
                    {item.description}
                  </p>
                )}
                {item.details.length > 0 && (
                  <dl className="mt-1 grid gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[auto_1fr]">
                    {item.details.map((d) => (
                      <div key={d.label} className="contents">
                        <dt className="text-navy-100/40">{d.label}</dt>
                        <dd className="whitespace-pre-wrap break-words text-navy-100/80">
                          {formatTimelineDetail(d)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
