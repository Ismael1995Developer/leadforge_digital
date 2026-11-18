"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useSearchParams } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  closestCorners,
  useDroppable,
  type DragStartEvent,
  type DragOverEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Target,
  Plus,
  Trash2,
  ClipboardList,
  FileSearch,
  Sparkles,
  LayoutGrid,
  BarChart3,
  Search,
  X as XIcon,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { Toast } from "@website/components/shared/Toast";
import { DealForm } from "./DealForm";
import { DealCard } from "./DealCard";
import { DealDetail } from "./DealDetail";
import { EnviarWhatsAppModal } from "./EnviarWhatsAppModal";
import { OnboardingForm } from "./OnboardingForm";
import { OnboardingViewer } from "./OnboardingViewer";
import { DealRecommendationViewer } from "./DealRecommendationViewer";
import { ComercialKpisPanel } from "./ComercialKpisPanel";
import type {
  DealBoard,
  DealDTO,
  DealTemperature,
} from "@backend/lib/crm/types";
import {
  BOARD_CLOSED_DEFAULT,
  DEAL_TEMPERATURES,
  DEAL_TEMPERATURE_LABELS,
  TERMINAL_STAGES,
} from "@backend/lib/crm/types";
import type { PipelineStageDTO } from "@backend/lib/crm/pipelines/types";
import type { CrmCatalogItemDTO } from "@backend/lib/crm/catalog/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import type { ComercialTabStat } from "@backend/lib/comercial/types";
import {
  useEquipe,
  usePipelines,
} from "@frontend/components/panel/shared/panel-queries";
import {
  SEARCH_DEBOUNCE_MS,
  isAbortError,
  useLatestRequest,
} from "@frontend/hooks/useLatestRequest";

type NextActionFilter = "" | "OVERDUE" | "NONE";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

function SortableCard({
  deal,
  onClick,
  onWhatsAppClick,
}: {
  deal: DealDTO;
  onClick: () => void;
  onWhatsAppClick: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: deal.id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
      {...attributes}
      {...listeners}
    >
      <DealCard
        deal={deal}
        onClick={onClick}
        onWhatsAppClick={onWhatsAppClick}
      />
    </div>
  );
}

function Column({
  stage,
  deals,
  totals,
  onLoadMore,
  onCardClick,
  onWhatsAppClick,
  columnRef,
  highlighted,
}: {
  stage: PipelineStageDTO;
  deals: DealDTO[];
  /** Ganho/Perdido (Feature-045.5): tamanho e valor da coluna inteira. */
  totals?: { count: number; value: number };
  /** Carrega mais fechados antigos (só quando há escondidos). */
  onLoadMore?: () => void;
  onCardClick: (d: DealDTO) => void;
  onWhatsAppClick: (d: DealDTO) => void;
  /** Recebe o elemento raiz da coluna — usado pra rolar até ela num deep-link do Dashboard. */
  columnRef?: (el: HTMLDivElement | null) => void;
  /** Breve destaque visual ao chegar via deep-link (?stage= do Dashboard). */
  highlighted?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const total =
    totals?.value ?? deals.reduce((sum, d) => sum + (d.estimatedValue ?? 0), 0);
  const count = totals?.count ?? deals.length;
  const hidden = count - deals.length;
  return (
    <div ref={columnRef} className="flex w-72 shrink-0 flex-col">
      <div className="mb-2 flex items-center justify-between px-1">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
          {stage.color && (
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: stage.color }}
            />
          )}
          {stage.name}
        </h3>
        <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-navy-100/40">
          {count}
        </span>
      </div>
      {total > 0 && (
        <p className="mb-2 px-1 text-[11px] text-emerald-300/70">
          {new Intl.NumberFormat("pt-BR", {
            style: "currency",
            currency: "BRL",
            maximumFractionDigits: 0,
          }).format(total)}
        </p>
      )}
      <div
        ref={setNodeRef}
        className={`flex min-h-[120px] flex-1 flex-col gap-2 rounded-xl border p-2 transition-colors ${
          highlighted
            ? "border-orange-400/60 bg-orange-400/[0.06] ring-2 ring-orange-400/40"
            : isOver
              ? "border-white/5 bg-white/5"
              : "border-white/5 bg-navy-950/40"
        }`}
      >
        {hidden > 0 && onLoadMore ? (
          <button
            type="button"
            onClick={onLoadMore}
            className="rounded-lg border border-white/10 px-2 py-1.5 text-xs text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
          >
            Mostrar mais antigos ({hidden})
          </button>
        ) : null}
        <SortableContext
          items={deals.map((d) => d.id)}
          strategy={verticalListSortingStrategy}
        >
          {deals.map((d) => (
            <SortableCard
              key={d.id}
              deal={d}
              onClick={() => onCardClick(d)}
              onWhatsAppClick={() => onWhatsAppClick(d)}
            />
          ))}
        </SortableContext>
      </div>
    </div>
  );
}

export function CRMBoard({
  space,
  embedded = false,
  onStatsChange,
}: {
  space: SpaceConfig;
  /** Sem ícone/título/altura de página própria — usado dentro da aba
   *  Comercial, que já tem seu próprio cabeçalho e espaçamento. */
  embedded?: boolean;
  /** Reporta os números pro cabeçalho da aba Comercial (ver Comercial.tsx). */
  onStatsChange?: (stats: ComercialTabStat[]) => void;
}) {
  // Deep-link do Dashboard (funil comercial): ?stage=&pipeline=&assignee=
  // consumidos só na primeira renderização — depois disso os filtros vivem
  // só no estado local (mesmo padrão de antes, sem sincronizar a URL de volta).
  const searchParams = useSearchParams();
  const [view, setView] = useState<"kanban" | "kpis">("kanban");
  const { pipelines } = usePipelines();
  const [pipelineId, setPipelineId] = useState<string | null>(() =>
    searchParams.get("pipeline"),
  );
  const { team } = useEquipe();
  const [assigneeId, setAssigneeId] = useState(
    () => searchParams.get("assignee") ?? "",
  );
  // Filtros adicionais do funil — nome/empresa, origem, temperatura, tags e
  // próxima ação. Reaproveitam `DealListFilters`/`getBoard`, que já
  // aceitavam `q`/`temperature`/`tag` sem nenhuma UI ligada a eles; só
  // `source`/`nextAction` são novos no backend (ver `crm/repository.ts`).
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [source, setSource] = useState("");
  const [temperature, setTemperature] = useState<DealTemperature | "">("");
  const [nextActionFilter, setNextActionFilter] =
    useState<NextActionFilter>("");
  const [tagOptions, setTagOptions] = useState<CrmCatalogItemDTO[]>([]);
  // Valores de `source` REALMENTE usados nos negócios já carregados — nunca
  // uma lista inventada (não há catálogo de origem, é texto livre). Só
  // cresce (nunca esconde um valor pelo qual o usuário já filtrou); reseta
  // ao trocar de pipeline, onde o universo de negócios é outro.
  const [sourceOptions, setSourceOptions] = useState<string[]>([]);
  const hasExtraFilters = q || tag || source || temperature || nextActionFilter;
  const [highlightStageCategory] = useState(() => searchParams.get("stage"));
  const [highlightedStageId, setHighlightedStageId] = useState<string | null>(
    null,
  );
  const columnRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [board, setBoard] = useState<DealBoard | null>(null);
  // Feature-045.5: quantos fechados (Ganho/Perdido) carregar por coluna.
  const [closedLimit, setClosedLimit] = useState(BOARD_CLOSED_DEFAULT);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [activeDeal, setActiveDeal] = useState<DealDTO | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [editing, setEditing] = useState<DealDTO | null>(null);
  const [viewingDealId, setViewingDealId] = useState<string | null>(null);
  const [whatsAppDealId, setWhatsAppDealId] = useState<string | null>(null);
  const [onboardingId, setOnboardingId] = useState<string | null>(null);
  const [viewingOnboarding, setViewingOnboarding] = useState(false);
  const [viewingRecommendation, setViewingRecommendation] = useState(false);
  // PR 8 (item 10): mensagem quando o servidor recusa um drop (ex.: soltar
  // na coluna "Perdido" — bloqueado desde este PR, ver `entersLost` em
  // lib/crm.moveDeal). `persistMove` já reverte a posição otimista
  // recarregando o board; isto só avisa o motivo, que antes era engolido
  // em silêncio.
  const [moveError, setMoveError] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  useEffect(() => {
    // Mesmo catálogo que `DealForm.tsx` já usa pro seletor de tags do
    // negócio — reaproveitado aqui pro filtro, não uma segunda fonte.
    fetch("/api/painel/crm/catalogo?kind=TAG")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.items) setTagOptions(j.items);
      })
      .catch(() => {});
  }, []);

  // Origem é texto livre (sem catálogo) — as opções do filtro são os
  // valores REAIS já vistos nos negócios carregados deste pipeline, nunca
  // uma lista inventada. Reseta ao trocar de pipeline (universo diferente).
  useEffect(() => setSourceOptions([]), [pipelineId]);
  useEffect(() => {
    if (!board) return;
    setSourceOptions((prev) => {
      const seen = new Set(prev);
      let changed = false;
      for (const deals of Object.values(board.columns)) {
        for (const d of deals) {
          if (d.source && !seen.has(d.source)) {
            seen.add(d.source);
            changed = true;
          }
        }
      }
      return changed
        ? Array.from(seen).sort((a, b) => a.localeCompare(b))
        : prev;
    });
  }, [board]);

  // Feature-045.3: só a última busca vale (a anterior é cancelada).
  const nextSignal = useLatestRequest();
  const fetchBoard = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const params = new URLSearchParams();
      if (pipelineId) params.set("pipelineId", pipelineId);
      if (assigneeId) params.set("assigneeId", assigneeId);
      if (q.trim()) params.set("q", q.trim());
      if (source) params.set("source", source);
      if (temperature) params.set("temperature", temperature);
      if (tag) params.set("tag", tag);
      if (nextActionFilter) params.set("nextAction", nextActionFilter);
      if (closedLimit !== BOARD_CLOSED_DEFAULT)
        params.set("closedLimit", String(closedLimit));
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await fetch(`/api/painel/crm${qs}`, {
        signal: nextSignal(),
      });
      if (res.ok) {
        const { board: b } = await res.json();
        setBoard(b);
        if (!pipelineId) setPipelineId(b.pipeline.id);
      }
    } catch (error) {
      if (!isAbortError(error)) throw error;
    } finally {
      setLoading(false);
    }
  }, [
    pipelineId,
    assigneeId,
    q,
    source,
    temperature,
    tag,
    nextActionFilter,
    closedLimit,
    nextSignal,
  ]);

  // Debounce curto (mesmo padrão de TicketsView.tsx): evita uma requisição
  // por tecla digitada na busca; para os demais filtros (selects), 250ms é
  // imperceptível e mantém um único caminho de disparo, sem duplicar lógica.
  useEffect(() => {
    const id = setTimeout(fetchBoard, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [fetchBoard]);

  // Verifica se o negócio em edição veio de um Onboarding (mostra "Ver diagnóstico").
  useEffect(() => {
    setOnboardingId(null);
    if (!editing) return;
    let active = true;
    fetch(`/api/painel/onboarding/by-deal/${editing.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active) setOnboardingId(j?.submission?.id ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [editing]);

  const stages = useMemo(() => board?.pipeline.stages ?? [], [board]);

  useEffect(() => {
    if (!board) return;
    const openStageIds = new Set(
      stages
        .filter((s) => !TERMINAL_STAGES.includes(s.category))
        .map((s) => s.id),
    );
    let openCount = 0;
    let openValue = 0;
    let wonCount = 0;
    for (const [stageId, deals] of Object.entries(board.columns)) {
      if (!openStageIds.has(stageId)) {
        const stage = stages.find((s) => s.id === stageId);
        if (stage?.category === "WON")
          wonCount += board.totals?.[stageId]?.count ?? deals.length;
        continue;
      }
      openCount += deals.length;
      openValue += deals.reduce((sum, d) => sum + (d.estimatedValue ?? 0), 0);
    }
    onStatsChange?.([
      { label: "Negócios em aberto", value: String(openCount) },
      { label: "Valor em aberto", value: brl.format(openValue) },
      { label: "Fechados (pipeline atual)", value: String(wonCount) },
    ]);
  }, [board, stages, onStatsChange]);

  // Rola até a coluna da etapa vinda do deep-link e a destaca por alguns
  // segundos — só uma vez, quando o funil carrega com uma etapa pedida.
  useEffect(() => {
    if (!highlightStageCategory || !board || view !== "kanban") return;
    const target = stages.find((s) => s.category === highlightStageCategory);
    if (!target) return;
    columnRefs.current.get(target.id)?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
    setHighlightedStageId(target.id);
    const timer = setTimeout(() => setHighlightedStageId(null), 2500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, view]);

  const findContainer = (id: string): string | undefined => {
    if (board?.columns[id]) return id;
    return stages.find((s) => board?.columns[s.id]?.some((d) => d.id === id))
      ?.id;
  };

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    const c = findContainer(id);
    if (c) setActiveDeal(board?.columns[c].find((d) => d.id === id) ?? null);
  };

  const onDragOver = (e: DragOverEvent) => {
    const { active, over } = e;
    if (!over || !board) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    const from = findContainer(activeId);
    const to = findContainer(overId);
    if (!from || !to || from === to) return;

    setBoard((prev) => {
      if (!prev) return prev;
      const fromItems = prev.columns[from];
      const toItems = prev.columns[to];
      const moved = fromItems.find((d) => d.id === activeId);
      if (!moved) return prev;
      let overIndex = toItems.findIndex((d) => d.id === overId);
      if (overIndex === -1) overIndex = toItems.length;
      return {
        ...prev,
        columns: {
          ...prev.columns,
          [from]: fromItems.filter((d) => d.id !== activeId),
          [to]: [
            ...toItems.slice(0, overIndex),
            moved,
            ...toItems.slice(overIndex),
          ],
        },
      };
    });
  };

  const persistMove = async (id: string, stageId: string, position: number) => {
    try {
      const res = await fetch(`/api/painel/crm/${id}/mover`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stageId, position }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error || "Não foi possível mover o negócio.");
      }
    } catch (err) {
      setMoveError(
        err instanceof Error
          ? err.message
          : "Não foi possível mover o negócio.",
      );
      fetchBoard();
    }
  };

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    setActiveDeal(null);
    if (!over || !board) return;
    const activeId = String(active.id);
    const to = findContainer(String(over.id));
    if (!to) return;

    const items = board.columns[to];
    const oldIndex = items.findIndex((d) => d.id === activeId);
    let newIndex = items.findIndex((d) => d.id === String(over.id));
    if (newIndex === -1) newIndex = items.length - 1;
    if (oldIndex === -1) return;

    const reordered = arrayMove(items, oldIndex, newIndex);
    setBoard((prev) =>
      prev ? { ...prev, columns: { ...prev.columns, [to]: reordered } } : prev,
    );
    // Ganho/Perdido mostram só o fim da coluna: soma os antigos não
    // carregados para o índice bater com a posição no banco (Feature-045.5).
    const offset = (board.totals?.[to]?.count ?? items.length) - items.length;
    persistMove(activeId, to, (newIndex < 0 ? 0 : newIndex) + offset);
  };

  const handleDelete = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/crm/${id}`, { method: "DELETE" });
    fetchBoard();
  };

  const initialStageId = stages.find((s) => s.isInitial)?.id ?? stages[0]?.id;

  return (
    <div
      className={
        embedded
          ? "flex h-[75vh] flex-col"
          : // `h-full` (não calc de viewport arbitrário): o `<main>` do
            // PanelShell já entrega a altura disponível abaixo do header
            // (mesmo padrão de TarefasBoard.tsx).
            "flex h-full min-h-0 flex-col p-1"
      }
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {!embedded && (
            <>
              <Target className={`h-6 w-6 ${space.accent.text}`} />
              <h1 className="text-2xl font-bold text-white">CRM — Funil</h1>
            </>
          )}
          {view === "kanban" && pipelines.length > 1 && (
            <select
              value={pipelineId ?? ""}
              onChange={(e) => setPipelineId(e.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id} className="bg-navy-950">
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {view === "kanban" && team.length > 0 && (
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              aria-label="Filtrar por responsável"
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="" className="bg-navy-950">
                Todos os responsáveis
              </option>
              {team.map((t) => (
                <option key={t.id} value={t.id} className="bg-navy-950">
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 p-1">
            <button
              type="button"
              onClick={() => setView("kanban")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                view === "kanban"
                  ? "bg-white/10 text-white"
                  : "text-navy-100/50 hover:text-white"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Funil
            </button>
            <button
              type="button"
              onClick={() => setView("kpis")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                view === "kpis"
                  ? "bg-white/10 text-white"
                  : "text-navy-100/50 hover:text-white"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Visão geral
            </button>
          </div>
          {view === "kanban" && (
            <>
              <button
                type="button"
                onClick={() => setShowOnboarding(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-semibold text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
              >
                <ClipboardList className="h-4 w-4" />
                Onboarding
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
              >
                <Plus className="h-4 w-4" />
                Novo lead
              </button>
            </>
          )}
        </div>
      </div>

      {view === "kanban" && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-navy-100/40" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por negócio ou empresa..."
              aria-label="Buscar por negócio ou empresa"
              className="w-56 rounded-lg border border-white/10 bg-navy-950/60 py-1.5 pl-8 pr-3 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
            />
          </div>
          <select
            value={temperature}
            onChange={(e) =>
              setTemperature(e.target.value as DealTemperature | "")
            }
            aria-label="Filtrar por temperatura"
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          >
            <option value="" className="bg-navy-950">
              Todas as temperaturas
            </option>
            {DEAL_TEMPERATURES.map((t) => (
              <option key={t} value={t} className="bg-navy-950">
                {DEAL_TEMPERATURE_LABELS[t]}
              </option>
            ))}
          </select>
          {sourceOptions.length > 0 && (
            <select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label="Filtrar por origem"
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="" className="bg-navy-950">
                Todas as origens
              </option>
              {sourceOptions.map((s) => (
                <option key={s} value={s} className="bg-navy-950">
                  {s}
                </option>
              ))}
            </select>
          )}
          {tagOptions.length > 0 && (
            <select
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              aria-label="Filtrar por tag"
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="" className="bg-navy-950">
                Todas as tags
              </option>
              {tagOptions.map((t) => (
                <option key={t.id} value={t.name} className="bg-navy-950">
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={nextActionFilter}
            onChange={(e) =>
              setNextActionFilter(e.target.value as NextActionFilter)
            }
            aria-label="Filtrar por próxima ação"
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          >
            <option value="" className="bg-navy-950">
              Qualquer próxima ação
            </option>
            <option value="OVERDUE" className="bg-navy-950">
              Atrasada
            </option>
            <option value="NONE" className="bg-navy-950">
              Sem próxima ação
            </option>
          </select>
          {hasExtraFilters && (
            <button
              type="button"
              onClick={() => {
                setQ("");
                setTag("");
                setSource("");
                setTemperature("");
                setNextActionFilter("");
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-navy-100/50 hover:bg-white/10 hover:text-white"
            >
              <XIcon className="h-3.5 w-3.5" />
              Limpar filtros
            </button>
          )}
        </div>
      )}

      {view === "kpis" ? (
        <ComercialKpisPanel space={space} />
      ) : loading || !board ? (
        <p className="text-sm text-navy-100/40">Carregando funil...</p>
      ) : hasExtraFilters &&
        Object.values(board.columns).every((deals) => deals.length === 0) ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 py-12 text-center">
          <p className="text-sm text-navy-100/60">
            Nenhum negócio corresponde aos filtros aplicados.
          </p>
          <button
            type="button"
            onClick={() => {
              setQ("");
              setTag("");
              setSource("");
              setTemperature("");
              setNextActionFilter("");
            }}
            className="text-xs font-medium text-orange-400 hover:underline"
          >
            Limpar filtros
          </button>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
        >
          <div className="flex flex-1 gap-4 overflow-x-auto pb-4">
            {stages.map((s) => (
              <Column
                key={s.id}
                stage={s}
                deals={board.columns[s.id] ?? []}
                totals={board.totals?.[s.id]}
                onLoadMore={() =>
                  setClosedLimit((n) => n + BOARD_CLOSED_DEFAULT)
                }
                onCardClick={(d) => setViewingDealId(d.id)}
                onWhatsAppClick={(d) => setWhatsAppDealId(d.id)}
                columnRef={(el) => {
                  if (el) columnRefs.current.set(s.id, el);
                  else columnRefs.current.delete(s.id);
                }}
                highlighted={highlightedStageId === s.id}
              />
            ))}
          </div>
          <DragOverlay>
            {activeDeal ? <DealCard deal={activeDeal} /> : null}
          </DragOverlay>
        </DndContext>
      )}

      {viewingDealId && (
        <DealDetail
          dealId={viewingDealId}
          spaceId={space.id}
          onClose={() => setViewingDealId(null)}
          onEdit={(d) => {
            setViewingDealId(null);
            setEditing(d);
          }}
          onChanged={fetchBoard}
          onDeleted={() => {
            setViewingDealId(null);
            fetchBoard();
          }}
        />
      )}

      {moveError && (
        <Toast
          message={moveError}
          type="error"
          onClose={() => setMoveError(null)}
        />
      )}

      {whatsAppDealId && (
        <EnviarWhatsAppModal
          dealId={whatsAppDealId}
          spaceId={space.id}
          onClose={() => setWhatsAppDealId(null)}
          onSent={fetchBoard}
        />
      )}

      {showCreate && (
        <Modal title="Novo lead / negócio" onClose={() => setShowCreate(false)}>
          <DealForm
            defaultPipelineId={pipelineId ?? undefined}
            defaultStageId={initialStageId}
            onCancel={() => setShowCreate(false)}
            onSuccess={() => {
              setShowCreate(false);
              fetchBoard();
            }}
          />
        </Modal>
      )}

      {editing && (
        <Modal title="Editar negócio" onClose={() => setEditing(null)}>
          <div className="mb-3 flex items-center justify-between gap-2">
            {onboardingId ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setViewingOnboarding(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
                >
                  <FileSearch className="h-3.5 w-3.5" />
                  Ver diagnóstico
                </button>
                <button
                  type="button"
                  onClick={() => setViewingRecommendation(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Ver recomendação
                </button>
              </div>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => handleDelete(editing.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <DealForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchBoard();
            }}
          />
        </Modal>
      )}

      {viewingOnboarding && onboardingId && (
        <Modal
          title="Diagnóstico de Onboarding"
          onClose={() => setViewingOnboarding(false)}
        >
          <OnboardingViewer submissionId={onboardingId} />
        </Modal>
      )}

      {viewingRecommendation && editing && (
        <Modal
          title="Necessidades e recomendação"
          onClose={() => setViewingRecommendation(false)}
        >
          <DealRecommendationViewer dealId={editing.id} />
        </Modal>
      )}

      {showOnboarding && (
        <Modal title="Onboarding" onClose={() => setShowOnboarding(false)}>
          <OnboardingForm
            onClose={() => setShowOnboarding(false)}
            onSuccess={() => {
              setShowOnboarding(false);
              fetchBoard();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
