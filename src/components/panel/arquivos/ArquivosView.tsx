"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  FolderArchive,
  FileText,
  ExternalLink,
  Trash2,
  Bot,
} from "lucide-react";
import type { ArchivedReportDTO } from "@/lib/retencao/repository";
import type { SpaceConfig } from "@/lib/spaces/config";

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ArquivosView({ space }: { space: SpaceConfig }) {
  const [reports, setReports] = useState<ArchivedReportDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/arquivos");
      if (res.ok) {
        const j = await res.json();
        setReports(j.reports ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const remove = async (id: string) => {
    if (!confirm("Excluir este relatório do histórico?")) return;
    await fetch(`/api/painel/arquivos/${id}`, { method: "DELETE" });
    fetchData();
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex items-center gap-3">
        <FolderArchive className={`h-6 w-6 ${space.accent.text}`} />
        <div>
          <h1 className="text-2xl font-bold text-white">Arquivos</h1>
          <p className="text-xs text-navy-100/50">
            Relatórios de arquivamento — gerados quando concluídos passam de 30
            dias e são removidos do sistema.
          </p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando…
          </div>
        ) : reports.length === 0 ? (
          <div className="p-12 text-center">
            <FolderArchive className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhum relatório arquivado ainda.
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/30">
              Quando cards concluídos passarem de 30 dias, o relatório de
              arquivamento aparece aqui.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-white/5">
            {reports.map((r) => (
              <li
                key={r.id}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
              >
                <FileText className="h-5 w-5 shrink-0 text-navy-100/30" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {r.title}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-navy-100/40">
                    <span>{fmtDateTime(r.createdAt)}</span>
                    <span>·</span>
                    <span>{r.itemCount} item(ns)</span>
                    {r.automatic && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <Bot className="h-3 w-3" />
                          automático
                        </span>
                      </>
                    )}
                  </p>
                </div>
                <a
                  href={`/api/painel/arquivos/${r.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir
                </a>
                <button
                  type="button"
                  onClick={() => remove(r.id)}
                  className="shrink-0 rounded-lg p-1.5 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                  aria-label="Excluir relatório"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
