"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  ClientTaskSummaryDTO,
  PaginatedResult,
} from "@backend/lib/clientes/comercial.types";
import {
  TASK_STATUS_LABELS,
  TASK_TYPE_LABELS,
  TASK_WORK_CONTEXT_LABELS,
  PRIORITY_LABELS,
} from "@backend/lib/tarefas/types";
import { fmtDate } from "@backend/lib/financeiro/format";
import { useComercialSection } from "./comercial/useComercialSection";
import { Pager } from "./comercial/Pager";

/** Separação visual por workContext (auditoria PR13 §11/§16) — nenhuma
 *  inferência de contexto acontece aqui, só agrupamento do que já veio do
 *  backend (a policy de Client obrigatório do PR12 permanece intocada).
 *  Correção pós-#296, item 11: INTERNAL é seu PRÓPRIO grupo ("Interna") —
 *  nunca agrupado junto do `null` legado, que são coisas semanticamente
 *  diferentes (INTERNAL é uma classificação explícita do PR12; `null` é
 *  dado nunca classificado). */
const GROUPS: {
  key: string;
  label: string;
  match: (t: ClientTaskSummaryDTO) => boolean;
}[] = [
  {
    key: "CLIENT_OPERATIONAL",
    label: "Operacional",
    match: (t) => t.workContext === "CLIENT_OPERATIONAL",
  },
  {
    key: "COMMERCIAL",
    label: "Comercial",
    match: (t) => t.workContext === "COMMERCIAL",
  },
  {
    key: "INTERNAL",
    label: "Interna",
    match: (t) => t.workContext === "INTERNAL",
  },
  {
    key: "OTHER",
    label: "Sem contexto / legado",
    match: (t) => t.workContext === null,
  },
];

export function ClientTarefasTab({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, loading, error } = useComercialSection<
    PaginatedResult<ClientTaskSummaryDTO>
  >(clientId, "tasks", page);

  if (loading && !data) {
    return <p className="text-sm text-navy-100/40">Carregando tarefas...</p>;
  }
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!data) return null;

  if (data.items.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">
        Nenhuma tarefa vinculada a este cliente.
      </p>
    );
  }

  return (
    <div>
      {GROUPS.map((group) => {
        const items = data.items.filter(group.match);
        if (items.length === 0) return null;
        return (
          <div key={group.key} className="mb-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-navy-100/40">
              {group.label}
            </h3>
            <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/5">
              {items.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-4 p-4"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">
                      {task.title}
                    </p>
                    <p className="text-xs text-navy-100/50">
                      {TASK_STATUS_LABELS[task.status]} ·{" "}
                      {TASK_TYPE_LABELS[task.type]}
                      {" · "}
                      {PRIORITY_LABELS[task.priority]}
                      {task.workContext
                        ? ` · ${TASK_WORK_CONTEXT_LABELS[task.workContext]}`
                        : ""}
                    </p>
                  </div>
                  {task.dueDate && (
                    <p className="shrink-0 text-xs text-navy-100/50">
                      {fmtDate(task.dueDate)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <Pager
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onChange={setPage}
      />
      <Link
        href="/dashboard/tarefas"
        className="mt-3 inline-block text-xs text-navy-100/40 hover:text-white hover:underline"
      >
        Abrir em Tarefas →
      </Link>
    </div>
  );
}
