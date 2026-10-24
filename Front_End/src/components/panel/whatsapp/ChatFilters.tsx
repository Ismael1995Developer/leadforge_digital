"use client";

import { useEffect, useState } from "react";
import { Filter } from "lucide-react";
import { cn } from "@/utils/utils";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@frontend/components/ui/Drawer";
import {
  countActiveFilters,
  type ChatFilterValues,
  type PeriodPreset,
} from "@backend/lib/whatsapp/chatFilters";
import { departmentLabel } from "@backend/lib/whatsapp/ui";

interface FieldOptions {
  departments: string[];
  agents: Array<[string, string]>;
  tags: string[];
}

const selectClass =
  "w-full rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80 outline-none transition-colors hover:border-white/20";

/** Os 6 campos de filtro, sem opinião sobre onde/como são exibidos —
 *  reaproveitado pela variante desktop (painel inline) e mobile (drawer). */
export function ChatFilterFields({
  values,
  onChange,
  departments,
  agents,
  tags,
}: {
  values: ChatFilterValues;
  onChange: (patch: Partial<ChatFilterValues>) => void;
} & FieldOptions) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <select
        value={values.status}
        onChange={(e) => onChange({ status: e.target.value })}
        aria-label="Filtrar por status"
        className={selectClass}
      >
        <option value="todos">Todos os status</option>
        <option value="novo">Novo</option>
        <option value="aguardando">Aguardando</option>
        <option value="em_atendimento">Em atendimento</option>
        <option value="pendente">Pendente</option>
        <option value="encerrado">Encerrado</option>
      </select>
      <select
        value={values.department}
        onChange={(e) => onChange({ department: e.target.value })}
        aria-label="Filtrar por fila"
        className={selectClass}
      >
        <option value="todos">Todas as filas</option>
        {departments.map((department) => (
          <option key={department} value={department}>
            {departmentLabel(department)}
          </option>
        ))}
      </select>
      <select
        value={values.assignee}
        onChange={(e) => onChange({ assignee: e.target.value })}
        aria-label="Filtrar por responsável"
        className={selectClass}
      >
        <option value="todos">Todos os responsáveis</option>
        {agents.map(([id, name]) => (
          <option key={id} value={id}>
            {name || "Sem nome"}
          </option>
        ))}
      </select>
      <select
        value={values.tag}
        onChange={(e) => onChange({ tag: e.target.value })}
        aria-label="Filtrar por tag"
        className={selectClass}
      >
        <option value="todos">Todas as tags</option>
        {tags.map((tag) => (
          <option key={tag} value={tag}>
            {tag}
          </option>
        ))}
      </select>
      <select
        value={values.period}
        onChange={(e) => onChange({ period: e.target.value as PeriodPreset })}
        aria-label="Filtrar por período"
        className={selectClass}
      >
        <option value="todos">Qualquer período</option>
        <option value="hoje">Hoje</option>
        <option value="7d">Últimos 7 dias</option>
        <option value="30d">Últimos 30 dias</option>
      </select>
      <label className="flex items-center gap-1.5 rounded-full border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-medium text-navy-100/80">
        <input
          type="checkbox"
          checked={values.unreadOnly}
          onChange={(e) => onChange({ unreadOnly: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-white/20 bg-navy-950 accent-emerald-500"
        />
        Só não lidas
      </label>
    </div>
  );
}

/** Desktop: botão compacto "Filtros (N)" que expande um painel inline —
 *  sem overlay/portal novo (o projeto não tem Popover, só Dialog/Drawer). */
export function ChatFiltersDesktop({
  values,
  onChange,
  onClear,
  departments,
  agents,
  tags,
}: {
  values: ChatFilterValues;
  onChange: (patch: Partial<ChatFilterValues>) => void;
  onClear: () => void;
} & FieldOptions) {
  const [open, setOpen] = useState(false);
  const count = countActiveFilters(values);

  return (
    <div className="border-b border-white/10">
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="chat-filters-panel"
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
            count > 0
              ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-100"
              : "border-white/10 text-navy-100/70 hover:bg-white/5",
          )}
        >
          <Filter className="h-3.5 w-3.5" />
          Filtros{count > 0 ? ` (${count})` : ""}
        </button>
        {count > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
          >
            Limpar filtros
          </button>
        )}
      </div>
      {open && (
        <div id="chat-filters-panel" className="px-3 pb-3">
          <ChatFilterFields
            values={values}
            onChange={onChange}
            departments={departments}
            agents={agents}
            tags={tags}
          />
        </div>
      )}
    </div>
  );
}

/** Mobile: botão "Filtros (N)" abre um bottom sheet com "Aplicar"/"Limpar" —
 *  o fetch só dispara ao confirmar, e o drawer fecha em seguida. */
export function ChatFiltersMobile({
  values,
  onApply,
  onClear,
  departments,
  agents,
  tags,
}: {
  values: ChatFilterValues;
  onApply: (next: ChatFilterValues) => void;
  onClear: () => void;
} & FieldOptions) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(values);
  const count = countActiveFilters(values);

  // Reseta o rascunho a partir dos filtros aplicados sempre que o drawer abre
  // — descarta qualquer edição não confirmada da última vez que foi fechado
  // sem "Aplicar".
  useEffect(() => {
    if (open) setDraft(values);
  }, [open, values]);

  const patchDraft = (patch: Partial<ChatFilterValues>) =>
    setDraft((prev) => ({ ...prev, ...patch }));

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={cn(
          "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-colors",
          count > 0
            ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-100"
            : "border-white/10 text-navy-100/70 hover:bg-white/5",
        )}
      >
        <Filter className="h-4 w-4" />
        Filtros{count > 0 ? ` (${count})` : ""}
      </button>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent className="max-h-[85dvh] bg-navy-900 text-white">
          <DrawerTitle className="px-4 pt-1 text-base font-semibold">
            Filtros
          </DrawerTitle>
          <DrawerDescription className="px-4 text-xs text-navy-100/50">
            Filtrar conversas por status, fila, responsável, tag e período.
          </DrawerDescription>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <ChatFilterFields
              values={draft}
              onChange={patchDraft}
              departments={departments}
              agents={agents}
              tags={tags}
            />
          </div>
          <div className="flex gap-2 border-t border-white/10 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => {
                onClear();
                setOpen(false);
              }}
              className="flex-1 rounded-lg border border-white/10 px-4 py-2.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5"
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={() => {
                onApply(draft);
                setOpen(false);
              }}
              className="flex-1 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
            >
              Aplicar filtros
            </button>
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
