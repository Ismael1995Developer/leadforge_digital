"use client";

/**
 * Modo Lista da área Projetos (C2.2) — mesma resposta do servidor que o
 * Kanban usa (`ProjectCardDTO`), só apresentada em tabela. Ordenação é
 * local, sobre os mesmos cards: nenhuma consulta paralela.
 */

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpDown, Lock } from "lucide-react";
import type { ProjectCardDTO } from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { OVERALL_STATUS_VIEW, fmtDateOnly } from "./labels";

type SortKey = "name" | "stage" | "progress" | "hours" | "tickets" | "endDate";

const COLUMNS: { key: SortKey; label: string; align?: "right" }[] = [
  { key: "name", label: "Projeto" },
  { key: "stage", label: "Etapa" },
  { key: "progress", label: "Progresso", align: "right" },
  { key: "hours", label: "Horas", align: "right" },
  { key: "tickets", label: "Tickets", align: "right" },
  { key: "endDate", label: "Prazo" },
];

function value(p: ProjectCardDTO, key: SortKey): string | number {
  switch (key) {
    case "name":
      return p.name.toLocaleLowerCase("pt-BR");
    case "stage":
      return p.currentStage?.number ?? 0;
    case "progress":
      return p.progress.progressPercent ?? -1;
    case "hours":
      return p.hours.executedSeconds;
    case "tickets":
      return p.tickets.total;
    case "endDate":
      return p.endDate;
  }
}

export function ProjetosLista({ projects }: { projects: ProjectCardDTO[] }) {
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({
    key: "endDate",
    asc: true,
  });

  const rows = [...projects].sort((a, b) => {
    const va = value(a, sort.key);
    const vb = value(b, sort.key);
    const cmp = va < vb ? -1 : va > vb ? 1 : 0;
    return sort.asc ? cmp : -cmp;
  });

  return (
    <div className="overflow-x-auto rounded-xl border border-white/10">
      <table className="w-full min-w-[860px] text-sm">
        <thead className="text-xs uppercase tracking-wide text-navy-100/50">
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.key}
                scope="col"
                aria-sort={
                  sort.key === c.key
                    ? sort.asc
                      ? "ascending"
                      : "descending"
                    : "none"
                }
                className={`px-3 py-2 ${c.align === "right" ? "text-right" : "text-left"}`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setSort((s) =>
                      s.key === c.key
                        ? { key: c.key, asc: !s.asc }
                        : { key: c.key, asc: true },
                    )
                  }
                  className="inline-flex items-center gap-1 hover:text-white"
                >
                  {c.label}
                  <ArrowUpDown className="h-3 w-3" aria-hidden />
                </button>
              </th>
            ))}
            <th scope="col" className="px-3 py-2 text-left">
              Tarefas
            </th>
            <th scope="col" className="px-3 py-2 text-left">
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {rows.map((p) => {
            const status = OVERALL_STATUS_VIEW[p.overallStatus];
            const locked = (p.stageGate?.requiredOpen ?? 0) > 0;
            return (
              <tr key={p.id}>
                <td className="px-3 py-2">
                  <Link
                    href={`/dashboard/planejamentos/${p.id}`}
                    className="font-medium text-white hover:underline"
                  >
                    {p.name}
                  </Link>
                </td>
                <td className="px-3 py-2 text-navy-100/70">
                  <span className="inline-flex items-center gap-1">
                    {p.stageCount === 0
                      ? "Sem etapas"
                      : `${p.currentStage?.label ?? "—"} (${p.currentStage?.number ?? "—"}/${p.stageCount})`}
                    {locked && (
                      <Lock
                        className="h-3 w-3 text-amber-300"
                        aria-label="etapa bloqueada por tarefa obrigatória"
                      />
                    )}
                  </span>
                </td>
                <td className="px-3 py-2 text-right text-navy-100/70">
                  {p.progress.progressPercent == null
                    ? "—"
                    : `${p.progress.progressPercent}%`}
                </td>
                <td className="px-3 py-2 text-right text-navy-100/70">
                  {fmtDuration(p.hours.executedSeconds)} /{" "}
                  {fmtDuration(p.hours.estimatedMinutes * 60)}
                </td>
                <td className="px-3 py-2 text-right text-navy-100/70">
                  {p.tickets.total}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`inline-flex items-center gap-1 ${p.overdue ? "text-red-300" : "text-navy-100/70"}`}
                  >
                    {p.overdue && (
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {fmtDateOnly(p.endDate)}
                  </span>
                </td>
                <td className="px-3 py-2 text-navy-100/70">
                  {p.progress.doneTaskCount} / {p.progress.plannedTaskCount}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${status.className}`}
                  >
                    {status.label}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
