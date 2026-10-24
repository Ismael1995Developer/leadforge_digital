"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { CRM_COLORS, type CrmColor } from "@backend/lib/crm/constants";
import type {
  CrmCatalogItemDTO,
  CrmCatalogKind,
} from "@backend/lib/crm/catalog/types";

/**
 * Gerência (CRUD) de um catálogo do CRM (Tags | Objeções | Motivos de
 * perda) — mesmo componente pros três, parametrizado por `kind` (o modelo no
 * banco é único, CrmCatalogItem). Admin.
 */
export function CrmCatalogSettings({
  kind,
  emptyHint,
}: {
  kind: CrmCatalogKind;
  emptyHint: string;
}) {
  const [items, setItems] = useState<CrmCatalogItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<CrmCatalogItemDTO | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(
        `/api/painel/crm/catalogo?kind=${kind}&includeInactive=1`,
      );
      const j = r.ok ? await r.json() : { items: [] };
      setItems(j.items ?? []);
    } finally {
      setLoading(false);
    }
  }, [kind]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSaved = (saved: CrmCatalogItemDTO) => {
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.id === saved.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      }
      return [...prev, saved].sort((a, b) => a.order - b.order);
    });
    setShowForm(false);
    setEditing(null);
  };

  const toggleActive = async (item: CrmCatalogItemDTO) => {
    const r = await fetch(`/api/painel/crm/catalogo/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: !item.active }),
    });
    if (!r.ok) return;
    onSaved((await r.json()).item as CrmCatalogItemDTO);
  };

  const remove = async (item: CrmCatalogItemDTO) => {
    const r = await fetch(`/api/painel/crm/catalogo/${item.id}`, {
      method: "DELETE",
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      window.alert(j.error ?? "Não foi possível excluir.");
      return;
    }
    setItems((prev) => prev.filter((x) => x.id !== item.id));
  };

  const move = async (item: CrmCatalogItemDTO, direction: -1 | 1) => {
    const active = items
      .filter((x) => x.active)
      .sort((a, b) => a.order - b.order);
    const idx = active.findIndex((x) => x.id === item.id);
    const neighbor = active[idx + direction];
    if (!neighbor) return;
    const [ra, rb] = await Promise.all([
      fetch(`/api/painel/crm/catalogo/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order: neighbor.order }),
      }),
      fetch(`/api/painel/crm/catalogo/${neighbor.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order: item.order }),
      }),
    ]);
    if (ra.ok) onSaved((await ra.json()).item as CrmCatalogItemDTO);
    if (rb.ok) onSaved((await rb.json()).item as CrmCatalogItemDTO);
  };

  const activeItems = items
    .filter((x) => x.active)
    .sort((a, b) => a.order - b.order);
  const inactiveItems = items.filter((x) => !x.active);

  return (
    <div>
      <div className="mb-3 flex items-center justify-end">
        {!showForm && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo item
          </button>
        )}
      </div>

      {showForm && (
        <CatalogItemForm
          kind={kind}
          editing={editing}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
          }}
          onSaved={onSaved}
        />
      )}

      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
        </div>
      ) : items.length === 0 ? (
        <p className="py-4 text-center text-xs text-navy-100/30">{emptyHint}</p>
      ) : (
        <ul className="space-y-2">
          {[...activeItems, ...inactiveItems].map((it) => {
            const activeIdx = activeItems.findIndex((x) => x.id === it.id);
            return (
              <li
                key={it.id}
                className={`flex items-start gap-3 rounded-xl border border-white/10 p-3 ${
                  it.active ? "bg-white/5" : "bg-white/[0.02] opacity-60"
                }`}
              >
                <span
                  className="mt-1 h-4 w-4 shrink-0 rounded-full"
                  style={{ backgroundColor: it.color ?? "#4b5563" }}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-white">
                    {it.name}
                    {!it.active && (
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-navy-100/50">
                        Inativo
                      </span>
                    )}
                  </p>
                  {it.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-navy-100/50">
                      {it.description}
                    </p>
                  )}
                </div>
                {it.active && (
                  <>
                    <button
                      type="button"
                      onClick={() => move(it, -1)}
                      disabled={activeIdx === 0}
                      aria-label="Mover para cima"
                      className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-20"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(it, 1)}
                      disabled={activeIdx === activeItems.length - 1}
                      aria-label="Mover para baixo"
                      className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-20"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(it);
                        setShowForm(true);
                      }}
                      aria-label="Editar"
                      className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => toggleActive(it)}
                  className="shrink-0 rounded-lg px-2 py-1.5 text-[11px] text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {it.active ? "Desativar" : "Reativar"}
                </button>
                <button
                  type="button"
                  onClick={() => remove(it)}
                  aria-label="Excluir"
                  className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function CatalogItemForm({
  kind,
  editing,
  onClose,
  onSaved,
}: {
  kind: CrmCatalogKind;
  editing: CrmCatalogItemDTO | null;
  onClose: () => void;
  onSaved: (saved: CrmCatalogItemDTO) => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [color, setColor] = useState<CrmColor | undefined>(
    (editing?.color as CrmColor | null) ?? undefined,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const isEdit = Boolean(editing);
      const url = isEdit
        ? `/api/painel/crm/catalogo/${editing?.id}`
        : "/api/painel/crm/catalogo";
      const body = isEdit
        ? { name, description, color }
        : { kind, name, description, color };
      const r = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setError(j.error ?? "Não foi possível salvar.");
        return;
      }
      const j = (await r.json()) as { item: CrmCatalogItemDTO };
      onSaved(j.item);
    } catch {
      setError("Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "w-full rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none";

  return (
    <div className="mb-3 space-y-3 rounded-xl border border-white/10 bg-navy-950/40 p-4">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Nome"
        maxLength={80}
        className={inputCls}
      />
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Descrição (opcional)"
        rows={2}
        maxLength={280}
        className={`${inputCls} resize-none`}
      />
      <div>
        <p className="mb-1.5 text-[11px] text-navy-100/40">Cor</p>
        <div className="flex flex-wrap gap-1.5">
          {CRM_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c === color ? undefined : c)}
              aria-label={`Cor ${c}`}
              className={`h-6 w-6 rounded-full transition-transform ${
                color === c
                  ? "scale-110 ring-2 ring-white/60 ring-offset-2 ring-offset-navy-950"
                  : ""
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
      </div>

      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !name.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {editing ? "Salvar" : "Criar"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
