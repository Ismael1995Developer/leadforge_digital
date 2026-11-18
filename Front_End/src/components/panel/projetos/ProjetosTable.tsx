"use client";

import { useEffect, useState, useRef } from "react";
import {
  PROJECT_FLOWS,
  SERVICE_TYPES,
  serviceLabel,
  stageLabel,
  type ProjectFlowId,
} from "@backend/lib/projetos/config";
import type { ProjectDTO } from "@backend/lib/projetos/types";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

interface ProjetosTableProps {
  /** Abre o popup de edição de um projeto. */
  onEdit: (p: ProjectDTO) => void;
  /** Incrementado externamente para forçar recarga após criar/editar. */
  refreshKey: number;
}

export function ProjetosTable({ onEdit, refreshKey }: ProjetosTableProps) {
  const [rows, setRows] = useState<ProjectDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [q, setQ] = useState("");
  const [flow, setFlow] = useState<string>("");

  useEffect(() => {
    const params = new URLSearchParams({ view: "table" });
    if (q.trim()) params.set("q", q.trim());
    if (flow) params.set("flow", flow);
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch(`/api/painel/projetos?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setRows(j?.projects ?? []))
      .finally(() => setLoading(false));
  }, [q, flow, refreshKey]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por título ou código..."
          className="w-64 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-cyan-400/60 focus:outline-none"
        />
        <select
          value={flow}
          onChange={(e) => setFlow(e.target.value)}
          className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-cyan-400/60 focus:outline-none"
        >
          <option value="" className="bg-navy-950">
            Todos os fluxos
          </option>
          {Object.values(PROJECT_FLOWS).map((f) => (
            <option key={f.id} value={f.id} className="bg-navy-950">
              {f.name}
            </option>
          ))}
        </select>
        <span className="ml-auto text-xs text-navy-100/40">
          {rows.length} projeto(s)
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="bg-white/5 text-xs uppercase tracking-wider text-navy-100/50">
            <tr>
              <th className="px-4 py-3 font-semibold">Código</th>
              <th className="px-4 py-3 font-semibold">Projeto</th>
              <th className="px-4 py-3 font-semibold">Tipo</th>
              <th className="px-4 py-3 font-semibold">Etapa</th>
              <th className="px-4 py-3 font-semibold">Concessionária</th>
              <th className="px-4 py-3 font-semibold">Cliente</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4">
                  <PanelSkeleton variant="table" label="Carregando projetos" />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-8 text-center text-navy-100/40"
                >
                  Nenhum projeto cadastrado.
                </td>
              </tr>
            ) : (
              rows.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => onEdit(p)}
                  className="cursor-pointer transition-colors hover:bg-white/5"
                >
                  <td className="px-4 py-3 text-navy-100/50">
                    {p.code ?? "—"}
                  </td>
                  <td className="px-4 py-3 font-medium text-white">
                    {p.title}
                  </td>
                  <td className="px-4 py-3 text-navy-100/70">
                    {serviceLabel(p.serviceType)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        p.stage === "rework"
                          ? "bg-red-500/15 text-red-300"
                          : "bg-cyan-500/10 text-cyan-300"
                      }`}
                    >
                      {stageLabel(p.flow as ProjectFlowId, p.stage)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-navy-100/70">
                    {p.concessionaria ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-navy-100/70">
                    {p.clientName ?? "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Lista de serviços por fluxo (helper exportado p/ reuso se necessário). */
export function servicesOfFlow(flow: ProjectFlowId) {
  return SERVICE_TYPES.filter((s) => s.flow === flow);
}
