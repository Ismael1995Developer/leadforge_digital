"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Users,
  Plus,
  Search,
  ChevronLeft,
  ChevronRight,
  Lock,
  Download,
  UploadCloud,
  Loader2,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { ClienteForm } from "./ClienteForm";
import { ClientStatusBadge } from "./ClientStatusBadge";
import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABELS,
  type ClientStatus,
  type ClientListResult,
} from "@backend/lib/clientes/types";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import {
  SEARCH_DEBOUNCE_MS,
  isAbortError,
  useLatestRequest,
} from "@frontend/hooks/useLatestRequest";

const EMPTY_STATS: ClientListResult["stats"] = {
  total: 0,
  lead: 0,
  negotiation: 0,
  active: 0,
  paused: 0,
  cancelled: 0,
};

export function ClientesList({ space }: { space: SpaceConfig }) {
  const router = useRouter();
  const [data, setData] = useState<ClientListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ClientStatus | "">("");
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Feature-045.3: só a última busca vale (a anterior é cancelada).
  const nextSignal = useLatestRequest();
  const fetchClients = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (status) params.set("status", status);
      params.set("page", String(page));
      const res = await fetch(`/api/painel/clientes?${params.toString()}`, {
        signal: nextSignal(),
      });
      if (res.ok) setData(await res.json());
    } catch (error) {
      if (!isAbortError(error)) throw error;
    } finally {
      setLoading(false);
    }
  }, [q, status, page, nextSignal]);

  // Debounce da busca/filtro/página.
  useEffect(() => {
    const t = setTimeout(fetchClients, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [fetchClients]);

  const stats = data?.stats ?? EMPTY_STATS;
  const clients = data?.clients ?? [];
  const totalPages = data
    ? Math.max(1, Math.ceil(data.total / data.pageSize))
    : 1;

  const statCards: { label: string; value: number; key: string }[] = [
    { label: "Total", value: stats.total, key: "total" },
    { label: CLIENT_STATUS_LABELS.LEAD, value: stats.lead, key: "lead" },
    {
      label: CLIENT_STATUS_LABELS.NEGOTIATION,
      value: stats.negotiation,
      key: "neg",
    },
    { label: CLIENT_STATUS_LABELS.ACTIVE, value: stats.active, key: "active" },
    { label: CLIENT_STATUS_LABELS.PAUSED, value: stats.paused, key: "paused" },
  ];

  const downloadTemplate = () => {
    window.location.assign("/api/painel/clientes/import/template");
  };

  const importSheet = async (file: File) => {
    setImporting(true);
    setImportMessage(null);
    setImportError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/painel/clientes/import", {
        method: "POST",
        body: form,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao importar planilha");
      const result = json.result;
      setImportMessage(
        `Importados: ${result.created} novo(s), ${result.skipped} ignorado(s) (duplicidade ou inválidos).`,
      );
      if (result.errors?.length) {
        setImportError(result.errors.slice(0, 3).join(" | "));
      }
      await fetchClients();
    } catch (error) {
      setImportError(
        error instanceof Error ? error.message : "Falha ao importar planilha",
      );
    } finally {
      setImporting(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  return (
    <PanelPage>
      {/* Cabeçalho */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Users className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Clientes</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadTemplate}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Download className="h-4 w-4" />
            Baixar modelo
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
            accept=".csv,.xlsx,.xls,.xml,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/xml,text/xml"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importSheet(file);
            }}
          />
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
          >
            <Plus className="h-4 w-4" />
            Novo cliente
          </button>
        </div>
      </div>

      {(importMessage || importError) && (
        <div className="mb-4 space-y-1 text-sm">
          {importMessage && (
            <p className="text-emerald-300/90">{importMessage}</p>
          )}
          {importError && <p className="text-orange-300/90">{importError}</p>}
        </div>
      )}

      {/* Stats */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {statCards.map((c) => (
          <div
            key={c.key}
            className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
          >
            <p className="text-2xl font-bold text-white">{c.value}</p>
            <p className="text-xs text-navy-100/50">{c.label}</p>
          </div>
        ))}
      </div>

      {/* Filtros */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-100/30" />
          <input
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            placeholder="Buscar por nome, contato, e-mail ou WhatsApp..."
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 py-2 pl-10 pr-3 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
          />
        </div>
        <select
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value as ClientStatus | "");
          }}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
        >
          <option value="" className="bg-navy-950">
            Todos os status
          </option>
          {CLIENT_STATUSES.map((s) => (
            <option key={s} value={s} className="bg-navy-950">
              {CLIENT_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>

      {/* Lista */}
      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando...
          </div>
        ) : clients.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              {q || status
                ? "Nenhum cliente encontrado com esses filtros."
                : "Nenhum cliente ainda. Crie o primeiro!"}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">Negócio</th>
                  <th className="px-4 py-3 font-medium">Contato</th>
                  <th className="px-4 py-3 font-medium">Segmento</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => router.push(`/dashboard/clientes/${c.id}`)}
                    className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                  >
                    <td className="px-4 py-3 font-medium text-white">
                      <span className="inline-flex items-center gap-2">
                        {c.companyName}
                        {c.billingBlocked && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
                            <Lock className="h-3 w-3" />
                            Inadimplente
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {c.contactName || c.whatsapp || c.email || "—"}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {c.segment || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <ClientStatusBadge status={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Paginação */}
      {data && data.total > data.pageSize && (
        <div className="mt-4 flex items-center justify-between text-sm text-navy-100/50">
          <span>
            {data.total} cliente{data.total !== 1 ? "s" : ""}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="rounded-lg border border-white/10 p-1.5 disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-lg border border-white/10 p-1.5 disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Modal de criação */}
      {showForm && (
        <Modal title="Novo cliente" onClose={() => setShowForm(false)}>
          <ClienteForm
            segments={space.segments}
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              setPage(1);
              fetchClients();
            }}
          />
        </Modal>
      )}
    </PanelPage>
  );
}
