"use client";

import { useCallback, useEffect, useState } from "react";
import { ClipboardList, FileDown, Loader2, Pencil, Plus } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { OnboardingForm } from "./OnboardingForm";
import { OnboardingViewer } from "./OnboardingViewer";
import type { ClientDTO } from "@/lib/clientes/types";
import type { OnboardingSubmissionDTO } from "@/lib/onboarding/types";

/**
 * Aba Onboarding da ficha do cliente. O diagnóstico é feito depois que o
 * cliente vira ativo, fica guardado aqui, pode ser editado e exportado em PDF —
 * base pros projetos do cliente.
 */
export function OnboardingTab({ client }: { client: ClientDTO }) {
  const [submission, setSubmission] = useState<OnboardingSubmissionDTO | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);

  const fetchOnboarding = useCallback(() => {
    setLoading(true);
    fetch(`/api/painel/onboarding/by-client/${client.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setSubmission(j?.submission ?? null))
      .finally(() => setLoading(false));
  }, [client.id]);

  useEffect(() => fetchOnboarding(), [fetchOnboarding]);

  const prefill = {
    companyName: client.companyName,
    contactName: client.contactName,
    cpfCnpj: client.cpfCnpj,
    whatsapp: client.whatsapp,
    email: client.email,
    website: client.website,
    instagram: client.instagram,
    segment: client.segment,
  };

  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-orange-400/80" />
          <h2 className="text-sm font-semibold text-white">
            Diagnóstico de Onboarding
          </h2>
        </div>
        {submission && (
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/painel/onboarding/${submission.id}/pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
            >
              <FileDown className="h-3.5 w-3.5" />
              Baixar PDF
            </a>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Pencil className="h-3.5 w-3.5" />
              Editar
            </button>
          </div>
        )}
      </div>

      {client.status !== "ACTIVE" && (
        <p className="mb-4 rounded-lg border border-amber-400/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200/70">
          O onboarding costuma ser preenchido depois que o cliente passa a
          ativo. Você pode preenchê-lo mesmo assim.
        </p>
      )}

      {submission ? (
        <OnboardingViewer submissionId={submission.id} />
      ) : (
        <div className="rounded-xl border border-dashed border-white/10 py-10 text-center">
          <p className="mb-4 text-sm text-navy-100/50">
            Este cliente ainda não tem onboarding preenchido.
          </p>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-amber-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
          >
            <Plus className="h-4 w-4" />
            Preencher onboarding
          </button>
        </div>
      )}

      {editing && (
        <Modal
          title={submission ? "Editar onboarding" : "Preencher onboarding"}
          onClose={() => setEditing(false)}
        >
          <OnboardingForm
            clientId={client.id}
            client={prefill}
            initial={submission ?? undefined}
            onClose={() => setEditing(false)}
            onSuccess={() => {
              setEditing(false);
              fetchOnboarding();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
