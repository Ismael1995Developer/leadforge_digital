"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  ClientMeetingSummaryDTO,
  PaginatedResult,
} from "@backend/lib/clientes/comercial.types";
import { MEETING_STATUS_LABELS } from "@backend/lib/reunioes/types";
import { useComercialSection } from "./comercial/useComercialSection";
import { Pager } from "./comercial/Pager";

export function ClientReunioesTab({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, loading, error } = useComercialSection<
    PaginatedResult<ClientMeetingSummaryDTO>
  >(clientId, "meetings", page);

  if (loading && !data) {
    return <p className="text-sm text-navy-100/40">Carregando reuniões...</p>;
  }
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!data) return null;

  if (data.items.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">
        Nenhuma reunião vinculada a este cliente.
      </p>
    );
  }

  return (
    <div>
      <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/5">
        {data.items.map((meeting) => (
          <div
            key={meeting.id}
            className="flex items-center justify-between gap-4 p-4"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">
                {meeting.title}
              </p>
              <p className="text-xs text-navy-100/50">
                {MEETING_STATUS_LABELS[meeting.status]}
                {meeting.dealTitle ? ` · ${meeting.dealTitle}` : ""}
              </p>
            </div>
            <p className="shrink-0 text-xs text-navy-100/50">
              {new Date(meeting.startedAt).toLocaleDateString("pt-BR")}
            </p>
          </div>
        ))}
      </div>
      <Pager
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onChange={setPage}
      />
      <Link
        href="/dashboard/reunioes"
        className="mt-3 inline-block text-xs text-navy-100/40 hover:text-white hover:underline"
      >
        Abrir em Reuniões →
      </Link>
    </div>
  );
}
