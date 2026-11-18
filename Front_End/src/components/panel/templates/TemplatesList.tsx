"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import {
  MessageSquare,
  Plus,
  Copy,
  CopyPlus,
  Check,
  Pencil,
  Braces,
  Search,
  Star,
} from "lucide-react";
import { TemplateForm } from "./TemplateForm";
import {
  TEMPLATE_CATEGORIES,
  TEMPLATE_CHANNELS,
  type TemplateDTO,
} from "@backend/lib/templates/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import type { ComercialTabStat } from "@backend/lib/comercial/types";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";
import {
  SEARCH_DEBOUNCE_MS,
  isAbortError,
  useLatestRequest,
} from "@frontend/hooks/useLatestRequest";
import { optimisticAction } from "@frontend/components/panel/shared/optimistic";

export function TemplatesList({
  space,
  embedded = false,
  onStatsChange,
}: {
  space: SpaceConfig;
  /** Sem ícone/título/padding de página própria — usado dentro da aba
   *  Comercial, que já tem seu próprio cabeçalho e espaçamento. */
  embedded?: boolean;
  /** Reporta os números pro cabeçalho da aba Comercial (ver Comercial.tsx). */
  onStatsChange?: (stats: ComercialTabStat[]) => void;
}) {
  const [templates, setTemplates] = useState<TemplateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [channel, setChannel] = useState("");
  const [sort, setSort] = useState<"az" | "recent" | "usage">("az");
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TemplateDTO | null>(null);
  // Ação "JSON" do card abre o MESMO TemplateForm de sempre, só que já com a
  // edição avançada em foco (nenhum editor/estado paralelo).
  const [editingOpensJson, setEditingOpensJson] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Feature-045.3: só a última busca vale (a anterior é cancelada).
  const nextSignal = useLatestRequest();
  const fetchTemplates = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (category) params.set("category", category);
      if (channel) params.set("channel", channel);
      if (favoriteOnly) params.set("favoriteOnly", "1");
      params.set("sort", sort);
      const res = await fetch(`/api/painel/templates?${params.toString()}`, {
        signal: nextSignal(),
      });
      if (res.ok) {
        const j = await res.json();
        setTemplates(j.templates ?? []);
      }
    } catch (error) {
      if (!isAbortError(error)) throw error;
    } finally {
      setLoading(false);
    }
  }, [q, category, channel, favoriteOnly, sort, nextSignal]);

  useEffect(() => {
    const t = setTimeout(fetchTemplates, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [fetchTemplates]);

  useEffect(() => {
    if (loading) return;
    const favorites = templates.filter((t) => t.favorite).length;
    onStatsChange?.([
      { label: "Templates", value: String(templates.length) },
      { label: "Favoritos", value: String(favorites) },
    ]);
  }, [templates, loading, onStatsChange]);

  const copy = async (t: TemplateDTO) => {
    try {
      await navigator.clipboard.writeText(t.body);
      setCopiedId(t.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      /* ignore */
    }
  };

  // Feature-045.6: excluir e favoritar mudam a tela na hora e voltam com
  // aviso se o servidor recusar.
  const deleteTemplate = async (id: string) => {
    setEditing(null);
    const before = templates;
    await optimisticAction({
      apply: () => setTemplates((prev) => prev.filter((x) => x.id !== id)),
      rollback: () => setTemplates(before),
      request: () => fetch(`/api/painel/templates/${id}`, { method: "DELETE" }),
      errorMessage: "Não foi possível excluir o template.",
    });
  };

  const toggleFavorite = async (t: TemplateDTO) => {
    const before = templates;
    const ok = await optimisticAction({
      apply: () =>
        setTemplates((prev) =>
          prev.map((x) =>
            x.id === t.id ? { ...x, favorite: !t.favorite } : x,
          ),
        ),
      rollback: () => setTemplates(before),
      request: () =>
        fetch(`/api/painel/templates/${t.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ favorite: !t.favorite }),
        }),
      errorMessage: "Não foi possível atualizar o favorito.",
    });
    // O servidor põe os favoritos na frente: a estrela muda na hora e a
    // ordem se reconcilia em seguida.
    if (ok) fetchTemplates();
  };

  const duplicate = async (t: TemplateDTO) => {
    await fetch(`/api/painel/templates/${t.id}/duplicar`, { method: "POST" });
    fetchTemplates();
  };

  const openEdit = (t: TemplateDTO) => {
    setEditingOpensJson(false);
    setEditing(t);
  };

  const openEditJson = (t: TemplateDTO) => {
    setEditingOpensJson(true);
    setEditing(t);
  };

  const selectCls =
    "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none";

  const body = (
    <>
      <div
        className={`mb-6 flex items-center ${embedded ? "justify-end" : "justify-between"}`}
      >
        {!embedded && (
          <div className="flex items-center gap-3">
            <MessageSquare className={`h-6 w-6 ${space.accent.text}`} />
            <h1 className="text-2xl font-bold text-white">Templates</h1>
          </div>
        )}
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          <Plus className="h-4 w-4" />
          Novo template
        </button>
      </div>

      {/* Filtros */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-100/30" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por título ou mensagem..."
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 py-2 pl-10 pr-3 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className={selectCls}
        >
          <option value="" className="bg-navy-950">
            Todas as categorias
          </option>
          {TEMPLATE_CATEGORIES.map((c) => (
            <option key={c} value={c} className="bg-navy-950">
              {c}
            </option>
          ))}
        </select>
        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className={selectCls}
        >
          <option value="" className="bg-navy-950">
            Todos os canais
          </option>
          {TEMPLATE_CHANNELS.map((c) => (
            <option key={c} value={c} className="bg-navy-950">
              {c}
            </option>
          ))}
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          className={selectCls}
        >
          <option value="az" className="bg-navy-950">
            A – Z
          </option>
          <option value="recent" className="bg-navy-950">
            Mais recentes
          </option>
          <option value="usage" className="bg-navy-950">
            Mais usados
          </option>
        </select>
        <button
          type="button"
          onClick={() => setFavoriteOnly((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm transition-colors ${
            favoriteOnly
              ? "border-amber-400/60 bg-amber-500/10 text-amber-300"
              : "border-white/10 text-navy-100/60 hover:bg-white/5"
          }`}
        >
          <Star className="h-3.5 w-3.5" />
          Favoritos
        </button>
      </div>

      {loading ? (
        <PanelSkeleton variant="list" label="Carregando templates" />
      ) : templates.length === 0 ? (
        <div className="rounded-xl border border-white/10 p-12 text-center">
          <MessageSquare className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
          <p className="text-sm text-navy-100/50">
            Nenhum template encontrado. Crie o primeiro!
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((t) => (
            <div
              key={t.id}
              className="flex flex-col rounded-xl border border-white/10 bg-white/5 p-4"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">{t.title}</h3>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-navy-100/60">
                    {t.category}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleFavorite(t)}
                    aria-label={t.favorite ? "Desfavoritar" : "Favoritar"}
                    className="text-navy-100/40 transition-colors hover:text-amber-300"
                  >
                    <Star
                      className={`h-3.5 w-3.5 ${t.favorite ? "fill-amber-300 text-amber-300" : ""}`}
                    />
                  </button>
                </div>
              </div>
              <p className="mb-3 line-clamp-4 flex-1 whitespace-pre-wrap text-xs text-navy-100/60">
                {t.body}
              </p>
              <div className="flex items-center justify-between">
                {t.channel ? (
                  <span className="text-[11px] text-navy-100/40">
                    {t.channel}
                  </span>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => copy(t)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-xs text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    {copiedId === t.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === t.id ? "Copiado" : "Copiar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditJson(t)}
                    className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                    aria-label="Editar em JSON"
                    title="Editar em JSON"
                  >
                    <Braces className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => duplicate(t)}
                    aria-label="Duplicar"
                    className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <CopyPlus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(t)}
                    className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                    aria-label="Editar"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {showForm && (
        <TemplateForm
          onCancel={() => setShowForm(false)}
          onSuccess={() => {
            setShowForm(false);
            fetchTemplates();
          }}
        />
      )}
      {editing && (
        <TemplateForm
          initial={editing}
          openJsonOnMount={editingOpensJson}
          onCancel={() => setEditing(null)}
          onDelete={() => deleteTemplate(editing.id)}
          onSuccess={() => {
            setEditing(null);
            fetchTemplates();
          }}
        />
      )}
    </>
  );

  if (embedded) return body;
  return <PanelPage>{body}</PanelPage>;
}
