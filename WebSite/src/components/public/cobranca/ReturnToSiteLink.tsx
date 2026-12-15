import { ArrowLeft } from "lucide-react";

/** Texto de exibição levado ao site de origem. Lista fechada: nunca prova de pagamento. */
export type ReturnStatus = "aprovado" | "pendente" | "recusado";

const STATUSES: readonly ReturnStatus[] = ["aprovado", "pendente", "recusado"];

/** Status de volta a partir do resultado do pagamento na tela. */
export function returnStatusFromPayment(status?: string | null): ReturnStatus {
  if (status === "approved") return "aprovado";
  if (status === "rejected" || status === "cancelled") return "recusado";
  return "pendente";
}

/**
 * Botão "Voltar para a Ultratech". `returnUrl` vem do servidor (constante,
 * ver lib/intake/ultratech-checkout.ts); daqui só sai o `status` da lista
 * fechada acima.
 */
export function ReturnToSiteLink({
  returnUrl,
  status,
  label = "Voltar para a Ultratech",
}: {
  returnUrl: string;
  status: ReturnStatus;
  label?: string;
}) {
  const safe = STATUSES.includes(status) ? status : "pendente";
  return (
    <a
      href={`${returnUrl}?status=${safe}`}
      rel="noopener noreferrer"
      className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
    >
      <ArrowLeft className="h-4 w-4" /> {label}
    </a>
  );
}
