"use client";

import { useEffect, useState, useRef } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileDown,
  FileText,
  FolderClosed,
  FolderOpen,
  Paperclip,
} from "lucide-react";
import {
  serviceLabel,
  getProjectDocuments,
} from "@backend/lib/projetos/config";
import type { ArchivedGroup } from "@backend/lib/projetos/types";
import {
  loadFormatOptions,
  saveFormatOptions,
  formatToQueryString,
  DEFAULT_FORMAT,
  type DocumentFormatOptions,
} from "@backend/lib/documentos/format-options";
import { DocumentFormatControls } from "@frontend/components/panel/forms/DocumentFormatControls";

export function ProjetosArquivado({ refreshKey }: { refreshKey: number }) {
  const [groups, setGroups] = useState<ArchivedGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [format, setFormat] = useState<DocumentFormatOptions>(DEFAULT_FORMAT);

  useEffect(() => setFormat(loadFormatOptions()), []);
  const updateFormat = (next: DocumentFormatOptions) => {
    setFormat(next);
    saveFormatOptions(next);
  };
  const fmtQs = formatToQueryString(format);

  useEffect(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch("/api/painel/projetos?view=archive")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setGroups(j?.groups ?? []))
      .finally(() => setLoading(false));
  }, [refreshKey]);

  const toggle = (key: string) =>
    setOpen((prev) => ({ ...prev, [key]: !prev[key] }));

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando arquivados...</p>;
  }
  if (groups.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
        Nenhum projeto ainda. Cada projeto ganha sua pasta aqui assim que é
        criado.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <DocumentFormatControls value={format} onChange={updateFormat} />
      {groups.map((g) => {
        const key = g.clientId ?? "__none__";
        const isOpen = open[key] ?? false;
        const totalDocs = g.projects.reduce(
          (n, p) => n + p.documents.length,
          0,
        );
        return (
          <div
            key={key}
            className="overflow-hidden rounded-xl border border-white/10 bg-navy-900/40"
          >
            <button
              type="button"
              onClick={() => toggle(key)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/5"
            >
              {isOpen ? (
                <FolderOpen className="h-5 w-5 text-cyan-400" />
              ) : (
                <FolderClosed className="h-5 w-5 text-cyan-400/70" />
              )}
              <span className="flex-1 font-semibold text-white">
                {g.clientName}
              </span>
              <span className="text-xs text-navy-100/40">
                {g.projects.length} projeto(s) · {totalDocs} doc(s)
              </span>
              {isOpen ? (
                <ChevronDown className="h-4 w-4 text-navy-100/40" />
              ) : (
                <ChevronRight className="h-4 w-4 text-navy-100/40" />
              )}
            </button>

            {isOpen && (
              <div className="divide-y divide-white/5 border-t border-white/5">
                {g.projects.map((p) => (
                  <div key={p.id} className="px-4 py-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="font-medium text-white">{p.title}</span>
                      <span className="rounded-full bg-cyan-500/10 px-2 py-0.5 text-[11px] text-cyan-300">
                        {serviceLabel(p.serviceType)}
                      </span>
                      {p.code && (
                        <span className="text-[11px] text-navy-100/30">
                          {p.code}
                        </span>
                      )}
                      <div className="ml-auto flex flex-wrap items-center gap-1.5">
                        {getProjectDocuments(p.serviceType, p.concessionaria)
                          .filter((d) => d.docxTemplate)
                          .map((d) => (
                            <a
                              key={d.id}
                              href={`/api/painel/projetos/${p.id}/docx/${d.id}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
                              title={`${d.label} (.docx oficial preenchido)`}
                            >
                              <FileDown className="h-3.5 w-3.5" />
                              {d.id.replace(/_/g, " ").toUpperCase()}
                            </a>
                          ))}
                        <a
                          href={`${p.pdfUrl}?${fmtQs}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 px-2.5 py-1 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/10"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Resumo (PDF)
                        </a>
                      </div>
                    </div>
                    {p.documents.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {p.documents.map((d) => (
                          <a
                            key={d.id}
                            href={d.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-navy-950/40 px-2 py-1 text-xs text-navy-100/70 transition-colors hover:border-cyan-400/40 hover:text-white"
                          >
                            <Paperclip className="h-3 w-3 text-cyan-400" />
                            {d.fileName ?? d.kind}
                          </a>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-navy-100/30">
                        Sem arquivos anexados.
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
