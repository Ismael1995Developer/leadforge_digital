"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  FileDown,
  Lock,
  Plus,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { PanelPage } from "@/components/panel/PanelPage";
import { ExportarCofreModal } from "./ExportarCofreModal";
import { AccessForm } from "./AccessForm";
import {
  ACCESS_STATUS_LABELS,
  ACCESS_STATUS_STYLES,
  type AccessDTO,
  type AccessStats,
} from "@/lib/acessos/types";
import type { SpaceConfig } from "@/lib/spaces/config";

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

  const remove = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/acessos/${id}`, { method: "DELETE" });
    fetchData();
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

  const kpis = [
    {
      label: "Com acesso",
      value: String(stats?.active ?? 0),
      accent: "text-emerald-300",
    },
    {
      label: "Pendentes",
      value: String(stats?.pending ?? 0),
      accent: "text-orange-300",
    },
    {
      label: "Total",
      value: String(stats?.total ?? 0),
      accent: "text-white",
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

      <div className="mb-6 grid grid-cols-3 gap-3">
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

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando...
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
                {accesses.map((a) => (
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
