"use client";

import { AlertTriangle, Building2, User } from "lucide-react";
import { serviceLabel } from "@backend/lib/projetos/config";
import { PRIORITY_LABELS, type Priority } from "@backend/lib/tarefas/types";
import type { ProjectDTO } from "@backend/lib/projetos/types";

const PRIORITY_DOT: Record<Priority, string> = {
  LOW: "bg-navy-100/30",
  MEDIUM: "bg-cyan-400",
  HIGH: "bg-amber-400",
  URGENT: "bg-red-500",
};

export function ProjetoCard({
  project,
  onClick,
}: {
  project: ProjectDTO;
  onClick?: () => void;
}) {
  const isRework = project.stage === "rework";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-xl border bg-navy-900/80 p-3 text-left shadow-sm transition-colors hover:border-cyan-400/40 ${
        isRework ? "border-red-500/40" : "border-white/10"
      }`}
    >
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <p className="text-sm font-semibold leading-snug text-white">
          {project.title}
        </p>
        <span
          className={`mt-1 h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOT[project.priority as Priority]}`}
          title={PRIORITY_LABELS[project.priority as Priority]}
        />
      </div>

      <p className="mb-2 text-[11px] text-cyan-400/80">
        {serviceLabel(project.serviceType)}
      </p>

      {isRework && project.reworkReason && (
        <p className="mb-2 flex items-center gap-1 rounded-md bg-red-500/10 px-2 py-1 text-[11px] text-red-300">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          {project.reworkReason}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-navy-100/50">
        {project.clientName && (
          <span className="inline-flex items-center gap-1">
            <User className="h-3 w-3" />
            {project.clientName}
          </span>
        )}
        {project.concessionaria && (
          <span className="inline-flex items-center gap-1">
            <Building2 className="h-3 w-3" />
            {project.concessionaria}
          </span>
        )}
        {project.code && (
          <span className="text-navy-100/30">{project.code}</span>
        )}
      </div>
    </button>
  );
}
