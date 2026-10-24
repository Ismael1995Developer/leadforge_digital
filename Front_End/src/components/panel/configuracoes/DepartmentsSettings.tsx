"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Archive,
  ArchiveRestore,
  Briefcase,
  Headphones,
  Loader2,
  Megaphone,
  Pencil,
  Plus,
  ShoppingCart,
  Target,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import {
  DEPARTMENT_COLORS,
  DEPARTMENT_ICONS,
  type DepartmentColor,
  type DepartmentIcon,
} from "@backend/lib/whatsapp/departments/constants";
import type { WaDepartmentDTO } from "@backend/lib/whatsapp/departments/types";

const ICONS: Record<DepartmentIcon, LucideIcon> = {
  Briefcase,
  Headphones,
  Wallet,
  ShoppingCart,
  Users,
  Megaphone,
  Target,
  Wrench,
};

const SUGGESTED_DEFAULTS = ["Comercial", "Suporte", "Financeiro"];

/** Gerência (CRUD) dos departamentos/filas do espaço ativo. Admin. */
export function DepartmentsSettings({
  space,
  spaceName,
}: {
  space: string;
  spaceName: string;
}) {
  const [items, setItems] = useState<WaDepartmentDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<WaDepartmentDTO | null>(null);
  const [creatingDefaults, setCreatingDefaults] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(
        `/api/painel/whatsapp/departments?space=${space}&includeInactive=1`,
      );
      const j = r.ok ? await r.json() : { departments: [] };
      setItems(j.departments ?? []);
    } catch {
      /* silencioso */
    } finally {
      setLoading(false);
    }
  }, [space]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSaved = (saved: WaDepartmentDTO) => {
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

  const toggleActive = async (item: WaDepartmentDTO) => {
    const r = await fetch(
      `/api/painel/whatsapp/departments/${item.id}?space=${space}`,
      {
        method: item.active ? "DELETE" : "PATCH",
        headers: { "content-type": "application/json" },
        body: item.active ? undefined : JSON.stringify({ active: true }),
      },
    );
    if (!r.ok) return;
    const j = (await r.json()) as { department: WaDepartmentDTO };
    onSaved(j.department);
  };

  const move = async (item: WaDepartmentDTO, direction: -1 | 1) => {
    const active = items
      .filter((x) => x.active)
      .sort((a, b) => a.order - b.order);
    const idx = active.findIndex((x) => x.id === item.id);
    const neighbor = active[idx + direction];
    if (!neighbor) return;

    const [a, b] = [
      { id: item.id, order: neighbor.order },
      { id: neighbor.id, order: item.order },
    ];
    const [ra, rb] = await Promise.all([
      fetch(`/api/painel/whatsapp/departments/${a.id}?space=${space}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order: a.order }),
      }),
      fetch(`/api/painel/whatsapp/departments/${b.id}?space=${space}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order: b.order }),
      }),
    ]);
    if (ra.ok) onSaved((await ra.json()).department as WaDepartmentDTO);
    if (rb.ok) onSaved((await rb.json()).department as WaDepartmentDTO);
  };

  const createDefaults = async () => {
    setCreatingDefaults(true);
    try {
      for (const name of SUGGESTED_DEFAULTS) {
        const r = await fetch("/api/painel/whatsapp/departments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            space,
            name,
            isDefault: name === SUGGESTED_DEFAULTS[0],
          }),
        });
        if (r.ok) onSaved((await r.json()).department as WaDepartmentDTO);
      }
    } finally {
      setCreatingDefaults(false);
    }
  };

  const activeItems = items
    .filter((x) => x.active)
    .sort((a, b) => a.order - b.order);
  const archivedItems = items.filter((x) => !x.active);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs text-navy-100/50">
          Espaço: <span className="text-navy-100/80">{spaceName}</span>
        </p>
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
            Novo departamento
          </button>
        )}
      </div>

      {showForm && (
        <DepartmentForm
          space={space}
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
        <div className="py-4 text-center">
          <p className="mb-3 text-xs text-navy-100/30">
            Nenhum departamento configurado ainda. As filas usam
            &ldquo;Comercial&rdquo; como padrão até você criar o primeiro.
          </p>
          <button
            type="button"
            onClick={createDefaults}
            disabled={creatingDefaults}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            {creatingDefaults && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            Criar sugestões (Comercial, Suporte, Financeiro)
          </button>
        </div>
      ) : (
        <ul className="space-y-2">
          {[...activeItems, ...archivedItems].map((d) => {
            const Icon = d.icon ? ICONS[d.icon as DepartmentIcon] : null;
            const activeIdx = activeItems.findIndex((x) => x.id === d.id);
            return (
              <li
                key={d.id}
                className={`flex items-start gap-3 rounded-xl border border-white/10 p-3 ${
                  d.active ? "bg-white/5" : "bg-white/[0.02] opacity-60"
                }`}
              >
                <span
                  className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${d.color ?? "#4b5563"}33` }}
                >
                  {Icon ? (
                    <Icon
                      className="h-3.5 w-3.5"
                      style={{ color: d.color ?? "#9ca3af" }}
                    />
                  ) : (
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: d.color ?? "#9ca3af" }}
                    />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-white">
                    {d.name}
                    {d.isDefault && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                        Padrão
                      </span>
                    )}
                    {!d.active && (
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-navy-100/50">
                        Arquivado
                      </span>
                    )}
                  </p>
                  {d.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-navy-100/50">
                      {d.description}
                    </p>
                  )}
                </div>
                {d.active && (
                  <>
                    <button
                      type="button"
                      onClick={() => move(d, -1)}
                      disabled={activeIdx === 0}
                      aria-label="Mover para cima"
                      className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-20"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(d, 1)}
                      disabled={activeIdx === activeItems.length - 1}
                      aria-label="Mover para baixo"
                      className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-20"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(d);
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
                  onClick={() => toggleActive(d)}
                  aria-label={d.active ? "Arquivar" : "Reativar"}
                  className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {d.active ? (
                    <Archive className="h-4 w-4" />
                  ) : (
                    <ArchiveRestore className="h-4 w-4" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function DepartmentForm({
  space,
  editing,
  onClose,
  onSaved,
}: {
  space: string;
  editing: WaDepartmentDTO | null;
  onClose: () => void;
  onSaved: (saved: WaDepartmentDTO) => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [color, setColor] = useState<DepartmentColor | undefined>(
    (editing?.color as DepartmentColor | null) ?? undefined,
  );
  const [icon, setIcon] = useState<DepartmentIcon | undefined>(
    (editing?.icon as DepartmentIcon | null) ?? undefined,
  );
  const [isDefault, setIsDefault] = useState(editing?.isDefault ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const isEdit = Boolean(editing);
      const url = isEdit
        ? `/api/painel/whatsapp/departments/${editing?.id}?space=${space}`
        : "/api/painel/whatsapp/departments";
      const body = isEdit
        ? { name, description, color, icon, isDefault }
        : { space, name, description, color, icon, isDefault };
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
      const j = (await r.json()) as { department: WaDepartmentDTO };
      onSaved(j.department);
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
        placeholder="Nome (ex.: Comercial)"
        maxLength={60}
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
          {DEPARTMENT_COLORS.map((c) => (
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

      <div>
        <p className="mb-1.5 text-[11px] text-navy-100/40">Ícone</p>
        <div className="flex flex-wrap gap-1.5">
          {DEPARTMENT_ICONS.map((iconName) => {
            const Icon = ICONS[iconName];
            return (
              <button
                key={iconName}
                type="button"
                onClick={() =>
                  setIcon(iconName === icon ? undefined : iconName)
                }
                aria-label={`Ícone ${iconName}`}
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                  icon === iconName
                    ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
                    : "border-white/10 text-navy-100/50 hover:bg-white/5"
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-navy-100/70">
        <input
          type="checkbox"
          checked={isDefault}
          onChange={(e) => setIsDefault(e.target.checked)}
          className="rounded border-white/20 bg-navy-900"
        />
        Usar como departamento padrão para conversas novas
      </label>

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
