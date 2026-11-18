"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bot,
  Download,
  ExternalLink,
  FileText,
  FolderArchive,
  Loader2,
  Trash2,
  UploadCloud,
} from "lucide-react";
import type { SpaceFileDTO } from "@backend/lib/arquivos/repository";
import type { ArchivedReportDTO } from "@backend/lib/retencao/repository";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";
import { optimisticAction } from "@frontend/components/panel/shared/optimistic";

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function ArquivosView({ space }: { space: SpaceConfig }) {
  const [files, setFiles] = useState<SpaceFileDTO[]>([]);
  const [reports, setReports] = useState<ArchivedReportDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstLoad = useRef(true);

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/arquivos");
      if (res.ok) {
        const json = await res.json();
        setFiles(json.files ?? []);
        setReports(json.reports ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const uploadFile = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const data = new FormData();
      data.append("file", file);
      const res = await fetch("/api/painel/arquivos", {
        method: "POST",
        body: data,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Falha ao enviar o arquivo.");
      }
      await fetchData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Falha ao enviar o arquivo.",
      );
    } finally {
      setUploading(false);
    }
  };

  // Feature-045.6: some na hora (a confirmação continua); volta com aviso
  // se o servidor recusar.
  const removeFile = async (id: string) => {
    if (!confirm("Excluir este arquivo?")) return;
    const before = files;
    await optimisticAction({
      apply: () => setFiles((prev) => prev.filter((f) => f.id !== id)),
      rollback: () => setFiles(before),
      request: () =>
        fetch(`/api/painel/arquivos/files/${id}`, { method: "DELETE" }),
      errorMessage: "Não foi possível excluir o arquivo.",
    });
  };

  const removeReport = async (id: string) => {
    if (!confirm("Excluir este relatorio do historico?")) return;
    const before = reports;
    await optimisticAction({
      apply: () => setReports((prev) => prev.filter((r) => r.id !== id)),
      rollback: () => setReports(before),
      request: () => fetch(`/api/painel/arquivos/${id}`, { method: "DELETE" }),
      errorMessage: "Não foi possível excluir o relatório.",
    });
  };

  return (
    <PanelPage>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <FolderArchive className={`h-6 w-6 ${space.accent.text}`} />
          <div>
            <h1 className="text-2xl font-bold text-white">Arquivos</h1>
            <p className="text-xs text-navy-100/50">
              Uploads e relatorios do espaco {space.name}.
            </p>
          </div>
        </div>
        <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-navy-100">
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <UploadCloud className="h-4 w-4" />
          )}
          {uploading ? "Enviando..." : "Enviar arquivo"}
          <input
            type="file"
            className="sr-only"
            disabled={uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) uploadFile(file);
            }}
          />
        </label>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
          {error}
        </div>
      )}

      <section className="mb-6 overflow-hidden rounded-xl border border-white/10">
        <div className="border-b border-white/10 px-4 py-3">
          <h2 className="text-sm font-semibold text-white">
            Arquivos enviados
          </h2>
          <p className="text-xs text-navy-100/40">
            Disponiveis apenas no espaco atual.
          </p>
        </div>

        {loading ? (
          <div className="p-3">
            <PanelSkeleton variant="table" label="Carregando arquivos" />
          </div>
        ) : files.length === 0 ? (
          <div className="p-10 text-center">
            <UploadCloud className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhum arquivo enviado neste espaco.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-white/5">
            {files.map((file) => (
              <li
                key={file.id}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
              >
                <FileText className="h-5 w-5 shrink-0 text-navy-100/30" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {file.title}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-navy-100/40">
                    <span>{fmtDateTime(file.createdAt)}</span>
                    <span>-</span>
                    <span>{fmtBytes(file.size)}</span>
                    <span>-</span>
                    <span>{file.mimeType}</span>
                  </p>
                </div>
                <a
                  href={file.downloadUrl}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar
                </a>
                <button
                  type="button"
                  onClick={() => removeFile(file.id)}
                  className="shrink-0 rounded-lg p-1.5 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                  aria-label="Excluir arquivo"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mb-3 flex items-center gap-3">
        <FileText className={`h-5 w-5 ${space.accent.text}`} />
        <div>
          <h2 className="text-sm font-semibold text-white">
            Relatorios automaticos
          </h2>
          <p className="text-xs text-navy-100/40">
            Gerados quando concluidos passam de 30 dias.
          </p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-3">
            <PanelSkeleton variant="table" label="Carregando relatórios" />
          </div>
        ) : reports.length === 0 ? (
          <div className="p-12 text-center">
            <FolderArchive className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhum relatorio arquivado ainda.
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/30">
              Quando cards concluidos passarem de 30 dias, o relatorio de
              arquivamento aparece aqui.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-white/5">
            {reports.map((report) => (
              <li
                key={report.id}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
              >
                <FileText className="h-5 w-5 shrink-0 text-navy-100/30" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {report.title}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-navy-100/40">
                    <span>{fmtDateTime(report.createdAt)}</span>
                    <span>-</span>
                    <span>{report.itemCount} item(ns)</span>
                    {report.automatic && (
                      <>
                        <span>-</span>
                        <span className="inline-flex items-center gap-1">
                          <Bot className="h-3 w-3" />
                          automatico
                        </span>
                      </>
                    )}
                  </p>
                </div>
                <a
                  href={`/api/painel/arquivos/${report.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir
                </a>
                <button
                  type="button"
                  onClick={() => removeReport(report.id)}
                  className="shrink-0 rounded-lg p-1.5 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                  aria-label="Excluir relatorio"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PanelPage>
  );
}
