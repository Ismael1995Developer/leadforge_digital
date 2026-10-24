"use client";

import { useEffect, useState } from "react";
import { Loader2, Paperclip } from "lucide-react";
import { ONBOARDING_QUESTIONS_BY_ID } from "@backend/lib/onboarding/questions";
import type { OnboardingSubmissionDTO } from "@backend/lib/onboarding/types";

/** Leitura (read-only) de um diagnóstico de Onboarding já preenchido. */
export function OnboardingViewer({ submissionId }: { submissionId: string }) {
  const [submission, setSubmission] = useState<OnboardingSubmissionDTO | null>(
    null,
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/painel/onboarding/${submissionId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setSubmission(j?.submission ?? null))
      .finally(() => setLoading(false));
  }, [submissionId]);

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
      </div>
    );
  }

  if (!submission) {
    return (
      <p className="py-4 text-center text-xs text-navy-100/30">
        Diagnóstico não encontrado.
      </p>
    );
  }

  const entries = Object.entries(submission.answers).filter(([, v]) =>
    Array.isArray(v) ? v.length > 0 : v.trim() !== "",
  );

  return (
    <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
      {submission.documents.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {submission.documents.map((d) => (
            <a
              key={d.id}
              href={`/api/painel/onboarding/documentos/${d.id}/download`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Paperclip className="h-3.5 w-3.5" />
              {d.kind === "logotipo" ? "Logotipo" : "Materiais"}: {d.fileName}
            </a>
          ))}
        </div>
      )}

      {entries.length === 0 ? (
        <p className="py-4 text-center text-xs text-navy-100/30">
          Nenhuma resposta preenchida.
        </p>
      ) : (
        <div className="space-y-2">
          {entries.map(([id, value]) => {
            const q = ONBOARDING_QUESTIONS_BY_ID[id];
            return (
              <div
                key={id}
                className="rounded-lg border border-white/5 bg-white/5 p-3"
              >
                <p className="text-xs font-medium text-navy-100/50">
                  {q?.label ?? id}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-white">
                  {Array.isArray(value) ? value.join(", ") : value}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
