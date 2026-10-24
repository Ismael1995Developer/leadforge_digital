"use client";

/**
 * Imprimir, Baixar PDF e Enviar por e-mail — sempre do relatório da aba
 * atual com os filtros globais. O PDF e o e-mail são montados no servidor a
 * partir do mesmo read-model da tela; aqui só se pede.
 */

import { useState } from "react";
import { Download, Loader2, Mail, Printer } from "lucide-react";
import type { ReportKind } from "@backend/lib/relatorios/validation";
import {
  reportFiltersQuery,
  type ReportFiltersState,
} from "./ReportFiltersBar";
import { ReportEmailModal } from "./ReportEmailModal";

export function ReportActions({
  kind,
  kinds,
  filters,
  periodText,
}: {
  kind: ReportKind;
  /** Tipos disponíveis neste espaço (para o seletor do e-mail). */
  kinds: { id: ReportKind; label: string }[];
  filters: ReportFiltersState;
  periodText: string;
}) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);

  const downloadPdf = async () => {
    setDownloading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/relatorios/pdf?${reportFiltersQuery(filters, { tipo: kind })}`,
      );
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || "Não foi possível gerar o PDF.");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const name =
        /filename="([^"]+)"/.exec(disposition)?.[1] ?? `relatorio-${kind}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Não foi possível gerar o PDF.",
      );
    } finally {
      setDownloading(false);
    }
  };

  const btn =
    "inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="print-hide flex flex-wrap items-center gap-2">
      <button type="button" className={btn} onClick={() => window.print()}>
        <Printer className="h-3.5 w-3.5" />
        Imprimir
      </button>
      <button
        type="button"
        className={btn}
        onClick={downloadPdf}
        disabled={downloading}
      >
        {downloading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        {downloading ? "Gerando PDF…" : "Baixar PDF"}
      </button>
      <button type="button" className={btn} onClick={() => setEmailOpen(true)}>
        <Mail className="h-3.5 w-3.5" />
        Enviar por e-mail
      </button>
      {error && (
        <span role="alert" className="text-xs text-red-300">
          {error}
        </span>
      )}
      {emailOpen && (
        <ReportEmailModal
          initialKind={kind}
          kinds={kinds}
          filters={filters}
          periodText={periodText}
          onClose={() => setEmailOpen(false)}
        />
      )}
    </div>
  );
}
