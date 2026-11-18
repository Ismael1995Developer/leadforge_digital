"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  FileDown,
  Lock,
  Plus,
  Search,
  Trash2,
  UploadCloud,
  X as XIcon,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { ExportarCofreModal } from "./ExportarCofreModal";
import { AccessForm } from "./AccessForm";
import {
  ACCESS_STATUSES,
  ACCESS_STATUS_LABELS,
  ACCESS_STATUS_STYLES,
  type AccessDTO,
  type AccessStats,
} from "@backend/lib/acessos/types";
import {
  EMPTY_ACCESS_FILTERS,
  NO_CLIENT,
  accessClientOptions,
  filterAccesses,
  hasActiveAccessFilters,
  type AccessStatusFilter,
  type AccessViewFilters,
} from "@backend/lib/acessos/filters";

const filterSelectCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { optimisticAction } from "@frontend/components/panel/shared/optimistic";

export function AcessosPanel({ space }: { space: SpaceConfig }) {
  const [exporting, setExporting] = useState(false);
  const [accesses, setAccesses] = useState<AccessDTO[]>([]);
  const [stats, setStats] = useState<AccessStats | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AccessDTO | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [filters, setFilters] =
    useState<AccessViewFilters>(EMPTY_ACCESS_FILTERS);

  const visible = useMemo(
    () => filterAccesses(accesses, filters),
    [accesses, filters],
  );
  const clientOptions = useMemo(
    () => accessClientOptions(accesses),
    [accesses],
  );
  const filtering = hasActiveAccessFilters(filters);
  const setFilter = <K extends keyof AccessViewFilters>(
    key: K,
    value: AccessViewFilters[K],
  ) => setFilters((f) => ({ ...f, [key]: value }));

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/acessos");
      if (res.ok) {
        const j = await res.json();
        setAccesses(j.accesses ?? []);
        setStats(j.stats ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Feature-045.6: some na hora; volta com aviso se o servidor recusar.
  const remove = async (id: string) => {
    setEditing(null);
    const before = accesses;
    await optimisticAction({
      apply: () => setAccesses((prev) => prev.filter((a) => a.id !== id)),
      rollback: () => setAccesses(before),
      request: () => fetch(`/api/painel/acessos/${id}`, { method: "DELETE" }),
      errorMessage: "Não foi possível excluir o acesso.",
    });
  };

  const downloadTemplate = () => {
    window.location.assign("/api/painel/acessos/import/template");
  };

  const importSheet = async (file: File) => {
    setImporting(true);
    setImportMessage(null);
    setImportError(null);
    try {
      const data = new FormData();
      data.append("file", file);
      const res = await fetch("/api/painel/acessos/import", {
        method: "POST",
        body: data,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao importar planilha");
      const result = json.result;
      setImportMessage(
        `Importados: ${result.created} novo(s), ${result.updated} atualizado(s), ${result.skipped} ignorado(s).`,
      );
      if (result.errors?.length) {
        setImportError(result.errors.slice(0, 3).join(" | "));
      }
      await fetchData();
    } catch (error) {
      setImportError(
        error instanceof Error ? error.message : "Falha ao importar planilha",
      );
    } finally {
      setImporting(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  // Cada card também é atalho de filtro de situação (Total limpa a situação).
  const kpis: {
    label: string;
    value: string;
    accent: string;
    status: AccessStatusFilter;
  }[] = [
    {
      label: "Com acesso",
      value: String(stats?.active ?? 0),
      accent: "text-emerald-300",
      status: "ACTIVE",
    },
    {
      label: "Pendentes",
      value: String(stats?.pending ?? 0),
      accent: "text-orange-300",
      status: "OPEN",
    },
    {
      label: "Total",
      value: String(stats?.total ?? 0),
      accent: "text-white",
      status: "",
    },
  ];

  return (
    <PanelPage>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <KeyRound className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Cofre de Acessos</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadTemplate}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Download className="h-4 w-4" />
            Baixar modelo Excel
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            disabled={importing}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            {importing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UploadCloud className="h-4 w-4" />
            )}
            {importing ? "Importando..." : "Importar planilha"}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) importSheet(file);
            }}
          />
          <button
            type="button"
            onClick={() => setExporting(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <FileDown className="h-4 w-4" />
            Exportar cofre
          </button>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
          >
            <Plus className="h-4 w-4" />
            Novo acesso
          </button>
        </div>
      </div>

      {(importMessage || importError) && (
        <div className="mb-4 space-y-2">
          {importMessage && (
            <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">
              {importMessage}
            </p>
          )}
          {importError && (
            <p className="rounded-lg border border-orange-500/25 bg-orange-500/10 px-3 py-2 text-sm text-orange-100">
              {importError}
            </p>
          )}
        </div>
      )}

      <div className="mb-4 grid grid-cols-3 gap-3">
        {kpis.map((k) => {
          const selected = filters.status === k.status;
          return (
            <button
              key={k.label}
              type="button"
              aria-pressed={selected}
              title={
                k.status
                  ? `Filtrar: ${k.label.toLowerCase()}`
                  : "Mostrar todas as situações"
              }
              onClick={() => setFilter("status", k.status)}
              className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                selected && k.status
                  ? "border-white/30 bg-white/10"
                  : "border-white/10 bg-white/5 hover:bg-white/10"
              }`}
            >
              <p className={`text-xl font-bold ${k.accent}`}>
                {loading ? "—" : k.value}
              </p>
              <p className="text-xs text-navy-100/50">{k.label}</p>
            </button>
          );
        })}
      </div>

      {!loading && accesses.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-navy-100/40" />
            <input
              type="text"
              value={filters.q}
              onChange={(e) => setFilter("q", e.target.value)}
              placeholder="Buscar plataforma, login, titular ou cliente..."
              aria-label="Buscar plataforma, login, titular ou cliente"
              className="w-72 max-w-full rounded-lg border border-white/10 bg-navy-950/60 py-1.5 pl-8 pr-3 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
            />
          </div>
          <select
            value={filters.status}
            onChange={(e) =>
              setFilter("status", e.target.value as AccessStatusFilter)
            }
            aria-label="Filtrar por situação"
            className={filterSelectCls}
          >
            <option value="" className="bg-navy-950">
              Todas as situações
            </option>
            <option value="OPEN" className="bg-navy-950">
              Em resolução (pendente, solicitado, recebido)
            </option>
            {ACCESS_STATUSES.map((s) => (
              <option key={s} value={s} className="bg-navy-950">
                {ACCESS_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            value={filters.clientId}
            onChange={(e) => setFilter("clientId", e.target.value)}
            aria-label="Filtrar por cliente"
            className={filterSelectCls}
          >
            <option value="" className="bg-navy-950">
              Todos os clientes
            </option>
            <option value={NO_CLIENT} className="bg-navy-950">
              Sem cliente vinculado
            </option>
            {clientOptions.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={filters.password}
            onChange={(e) =>
              setFilter(
                "password",
                e.target.value as AccessViewFilters["password"],
              )
            }
            aria-label="Filtrar por senha guardada"
            className={filterSelectCls}
          >
            <option value="" className="bg-navy-950">
              Com ou sem senha
            </option>
            <option value="with" className="bg-navy-950">
              Com senha guardada
            </option>
            <option value="without" className="bg-navy-950">
              Sem senha guardada
            </option>
          </select>
          {filtering && (
            <button
              type="button"
              onClick={() => setFilters(EMPTY_ACCESS_FILTERS)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-navy-100/50 hover:bg-white/10 hover:text-white"
            >
              <XIcon className="h-3.5 w-3.5" />
              Limpar filtros
            </button>
          )}
          <span className="ml-auto text-xs text-navy-100/40">
            {filtering
              ? `Mostrando ${visible.length} de ${accesses.length}`
              : `${accesses.length} acesso(s)`}
          </span>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando...
          </div>
        ) : accesses.length > 0 && visible.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-navy-100/50">
              Nenhum acesso com esses filtros.
            </p>
            <button
              type="button"
              onClick={() => setFilters(EMPTY_ACCESS_FILTERS)}
              className="mt-2 text-xs font-medium text-orange-400 hover:underline"
            >
              Limpar filtros
            </button>
          </div>
        ) : accesses.length === 0 ? (
          <div className="p-12 text-center">
            <KeyRound className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhum acesso. Cadastre Meta, Google Ads, hospedagem, domínio...
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/30">
              Rastreie só a situação do acesso — sem guardar senhas.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">Plataforma</th>
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Login</th>
                  <th className="px-4 py-3 font-medium">Situação</th>
                  <th className="px-4 py-3 font-medium">Link</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => setEditing(a)}
                    className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                  >
                    <td className="px-4 py-3 font-medium text-white">
                      {a.platform}
                      {a.holder && (
                        <span className="ml-2 text-[10px] uppercase text-navy-100/30">
                          {a.holder}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-navy-100/70">
                      {a.clientName || "—"}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      <span className="inline-flex items-center gap-1.5">
                        {a.identifier || "—"}
                        {a.hasPassword && (
                          <Lock
                            className="h-3 w-3 text-emerald-400/70"
                            aria-label="Senha guardada"
                          />
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ACCESS_STATUS_STYLES[a.status]}`}
                      >
                        {ACCESS_STATUS_LABELS[a.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {a.url ? (
                        <a
                          href={a.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          abrir
                        </a>
                      ) : (
                        <span className="text-navy-100/30">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {exporting && (
        <ExportarCofreModal
          spaceAtual={space.id}
          onClose={() => setExporting(false)}
        />
      )}

      {showForm && (
        <Modal title="Novo acesso" onClose={() => setShowForm(false)}>
          <AccessForm
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              fetchData();
            }}
          />
        </Modal>
      )}
      {editing && (
        <Modal title="Editar acesso" onClose={() => setEditing(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => remove(editing.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <AccessForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchData();
            }}
          />
        </Modal>
      )}
    </PanelPage>
  );
}
