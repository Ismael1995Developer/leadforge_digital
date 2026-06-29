"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { Wrench, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { ToolForm } from "./ToolForm";
import {
  TOOL_CYCLE_LABELS,
  type ToolDTO,
  type ToolStats,
} from "@/lib/ferramentas/types";
import type { SpaceConfig } from "@/lib/spaces/config";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function FerramentasPanel({ space }: { space: SpaceConfig }) {
  const [tools, setTools] = useState<ToolDTO[]>([]);
  const [stats, setStats] = useState<ToolStats | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ToolDTO | null>(null);

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/ferramentas");
      if (res.ok) {
        const j = await res.json();
        setTools(j.tools ?? []);
        setStats(j.stats ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const remove = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/ferramentas/${id}`, { method: "DELETE" });
    fetchData();
  };

  const kpis = [
    {
      label: "Custo mensal",
      value: brl.format(stats?.monthlyTotal ?? 0),
      accent: "text-orange-300",
    },
    {
      label: "Custo anual",
      value: brl.format(stats?.yearlyTotal ?? 0),
      accent: "text-cyan-300",
    },
    {
      label: "Ferramentas ativas",
      value: String(stats?.count ?? 0),
      accent: "text-white",
    },
  ];

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Wrench className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Ferramentas</h1>
        </div>
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          <Plus className="h-4 w-4" />
          Nova ferramenta
        </button>
      </div>

      <div className="mb-6 grid grid-cols-3 gap-3">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
          >
            <p className={`text-xl font-bold ${k.accent}`}>
              {loading ? "—" : k.value}
            </p>
            <p className="text-xs text-navy-100/50">{k.label}</p>
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando...
          </div>
        ) : tools.length === 0 ? (
          <div className="p-12 text-center">
            <Wrench className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhuma ferramenta. Adicione Canva, ChatGPT, VPS, domínios...
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">Ferramenta</th>
                  <th className="px-4 py-3 font-medium">Custo</th>
                  <th className="px-4 py-3 font-medium">/mês</th>
                  <th className="px-4 py-3 font-medium">Venc.</th>
                  <th className="px-4 py-3 font-medium">Repasse</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setEditing(t)}
                    className={`cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5 ${
                      t.active ? "" : "opacity-50"
                    }`}
                  >
                    <td className="px-4 py-3 font-medium text-white">
                      {t.name}
                      {t.category && (
                        <span className="ml-2 text-[10px] uppercase text-navy-100/30">
                          {t.category}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-navy-100/70">
                      {brl.format(t.cost)}
                      <span className="ml-1 text-[11px] text-navy-100/40">
                        / {TOOL_CYCLE_LABELS[t.cycle].toLowerCase()}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {brl.format(t.monthlyCost)}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {t.dueDay ? `dia ${t.dueDay}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {t.clientName || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showForm && (
        <Modal title="Nova ferramenta" onClose={() => setShowForm(false)}>
          <ToolForm
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              fetchData();
            }}
          />
        </Modal>
      )}
      {editing && (
        <Modal title="Editar ferramenta" onClose={() => setEditing(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => remove(editing.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <ToolForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchData();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
