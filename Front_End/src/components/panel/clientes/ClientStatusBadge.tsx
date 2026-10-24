import {
  CLIENT_STATUS_LABELS,
  type ClientStatus,
} from "@backend/lib/clientes/types";

const STYLES: Record<ClientStatus, string> = {
  LEAD: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  NEGOTIATION: "bg-orange-500/15 text-orange-300 border-orange-500/30",
  ACTIVE: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  PAUSED: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  CANCELLED: "bg-red-500/15 text-red-300 border-red-500/30",
};

export function ClientStatusBadge({ status }: { status: ClientStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STYLES[status]}`}
    >
      {CLIENT_STATUS_LABELS[status]}
    </span>
  );
}
