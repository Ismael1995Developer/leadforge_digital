"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import * as api from "@backend/lib/planejamento-editorial/client";
import {
  DEFAULT_PDF_OPTIONS,
  PDF_OPTION_LABELS,
  PDF_OPTION_GROUP_LABELS,
  type PdfOptionGroup,
} from "@backend/lib/planejamento-editorial/pdf-options";
import type { EditorialPdfOptions } from "@backend/lib/planejamento-editorial/pdf-options";
import type { ClientDocumentDTO } from "@backend/lib/planejamento-editorial/types";
import { checkboxCls } from "./formClasses";

interface ExportarMaterialModalProps {
  clientId: string;
  planId: string;
  onClose: () => void;
}

const KIND_PLANO_PDF = "PLANO_EDITORIAL_PDF";
const GROUP_ORDER: PdfOptionGroup[] = ["capa", "conteudo", "encerramento"];

const DETAIL_LEVEL_LABELS: Record<string, string> = {
  resumido: "Resumido",
  detalhado: "Detalhado",
};

function isAnySectionSelected(options: EditorialPdfOptions): boolean {
  return PDF_OPTION_LABELS.some(({ key }) => options[key] as boolean);
}

export function ExportarMaterialModal({
  clientId,
  planId,
  onClose,
}: ExportarMaterialModalProps) {
  const [options, setOptions] =
    useState<EditorialPdfOptions>(DEFAULT_PDF_OPTIONS);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [documents, setDocuments] = useState<ClientDocumentDTO[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [logoStatus, setLogoStatus] = useState<api.PdfLogoStatus | null>(null);

  const loadDocs = () => {
    setLoadingDocs(true);
    api
      .fetchClientDocuments(clientId)
      .then((docs) =>
        setDocuments(
          docs.filter((d) => d.kind === KIND_PLANO_PDF && d.planId === planId),
        ),
      )
      .catch(() => setDocuments([]))
      .finally(() => setLoadingDocs(false));
  };

  useEffect(loadDocs, [clientId, planId]);

  useEffect(() => {
    api
      .fetchLogoStatus(clientId, planId)
      .then(setLogoStatus)
      .catch(() => setLogoStatus(null));
  }, [clientId, planId]);

  const toggle = (key: keyof EditorialPdfOptions) => {
    if (key === "detailLevel") return;
    setSuccess(false);
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const canGenerate = isAnySectionSelected(options);

  const generate = async () => {
    if (!canGenerate || generating) return;
    setGenerating(true);
    setError(null);
    setSuccess(false);
    try {
      const latest = documents[0];
      await api.generatePlanDocument(clientId, planId, options, latest?.id);
      setSuccess(true);
      loadDocs();
    } catch (err) {
      setError(
        err instanceof api.PlanejamentoApiError
          ? err.message
          : "Não foi possível gerar o documento. Tente novamente.",
      );
    } finally {
      setGenerating(false);
    }
  };

  const showClientLogoWarning =
    options.includeCover &&
    options.includeClientLogo &&
    logoStatus?.hasClientLogo === false;

  return (
    <Modal title="Gerar material para o cliente" onClose={onClose}>
      <div className="space-y-5">
        {GROUP_ORDER.map((group) => {
          const items = PDF_OPTION_LABELS.filter((o) => o.group === group);
          const headingId = `pdf-option-group-${group}`;
          return (
            <div key={group} role="group" aria-labelledby={headingId}>
              <p
                id={headingId}
                className="mb-2 text-xs font-medium text-navy-100/60"
              >
                {PDF_OPTION_GROUP_LABELS[group]}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {items.map(({ key, label }) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2 text-sm text-white"
                  >
                    <input
                      type="checkbox"
                      checked={options[key] as boolean}
                      onChange={() => toggle(key)}
                      className={checkboxCls}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          );
        })}

        {showClientLogoWarning && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 translate-y-0.5" />
            Este cliente não tem logotipo cadastrado (Onboarding → Logotipo) — a
            capa será gerada sem ele.
          </p>
        )}

        <div>
          <p className="mb-2 text-xs font-medium text-navy-100/60">
            Nível de detalhe
          </p>
          <div className="flex gap-2">
            {(["resumido", "detalhado"] as const).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() =>
                  setOptions((prev) => ({ ...prev, detailLevel: level }))
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  options.detailLevel === level
                    ? "border-emerald-400/50 bg-emerald-400/10 text-emerald-200"
                    : "border-white/10 bg-white/5 text-navy-100/60 hover:bg-white/10 hover:text-white"
                }`}
              >
                {level === "resumido" ? "Resumido" : "Detalhado"}
              </button>
            ))}
          </div>
        </div>

        {!canGenerate && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            Selecione ao menos uma seção pra gerar o PDF.
          </p>
        )}

        {error && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        )}

        {success && (
          <p className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            PDF gerado com sucesso.
          </p>
        )}

        <button
          type="button"
          onClick={generate}
          disabled={generating || !canGenerate}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:scale-100"
        >
          {generating ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <FileText className="h-4 w-4" />
          )}
          Gerar PDF
        </button>

        <div className="border-t border-white/10 pt-4">
          <p className="mb-2 text-xs font-medium text-navy-100/60">
            Versões geradas
          </p>
          {loadingDocs ? (
            <Loader2 className="h-4 w-4 animate-spin text-navy-100/40" />
          ) : documents.length === 0 ? (
            <p className="text-xs text-navy-100/40">
              Nenhum PDF gerado ainda para este planejamento.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {documents.map((doc) => (
                <li key={doc.id}>
                  <a
                    href={api.documentDownloadUrl(clientId, doc.id)}
                    className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-navy-100/70 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span className="flex-1 truncate">
                      Versão {doc.version} —{" "}
                      {new Date(doc.generatedAt).toLocaleString("pt-BR")}
                      {doc.detailLevel
                        ? ` — ${DETAIL_LEVEL_LABELS[doc.detailLevel]}`
                        : ""}
                      {doc.createdByName ? ` — por ${doc.createdByName}` : ""}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
