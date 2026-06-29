"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, Plus, Trash2, ExternalLink, Lock } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { AccessForm } from "./AccessForm";
import {
  ACCESS_STATUS_LABELS,
  ACCESS_STATUS_STYLES,
  type AccessDTO,
  type AccessStats,
} from "@/lib/acessos/types";
import type { SpaceConfig } from "@/lib/spaces/config";

export function AcessosPanel({ space }: { space: SpaceConfig }) {
  const [accesses, setAccesses] = useState<AccessDTO[]>([]);
  const [stats, setStats] = useState<AccessStats | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AccessDTO | null>(null);

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/acessos");
      if (res.ok) {
        const j = await res.json();
        setAccesses(j.accesses ?? []);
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
    await fetch(`/api/painel/acessos/${id}`, { method: "DELETE" });
    fetchData();
  };

  const kpis = [
    {
      label: "Com acesso",
      value: String(stats?.active ?? 0),
      accent: "text-emerald-300",
    },
    {
      label: "Pendentes",
      value: String(stats?.pending ?? 0),
      accent: "text-orange-300",
    },
    {
      label: "Total",
      value: String(stats?.total ?? 0),
      accent: "text-white",
    },
  ];

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <KeyRound className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Cofre de Acessos</h1>
        </div>
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          <Plus className="h-4 w-4" />
          Novo acesso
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
        ) : accesses.length === 0 ? (
          <div className="p-12 text-center">
            <KeyRound className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhum acesso. Cadastre Meta, Google Ads, hospedagem, domínio...
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-navy-100/30">
              Rastreie só a situação do acesso — sem guardar senhas.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">Plataforma</th>
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Login</th>
                  <th className="px-4 py-3 font-medium">Situação</th>
                  <th className="px-4 py-3 font-medium">Link</th>
                </tr>
              </thead>
              <tbody>
                {accesses.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => setEditing(a)}
                    className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                  >
                    <td className="px-4 py-3 font-medium text-white">
                      {a.platform}
                      {a.holder && (
                        <span className="ml-2 text-[10px] uppercase text-navy-100/30">
                          {a.holder}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-navy-100/70">
                      {a.clientName || "—"}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      <span className="inline-flex items-center gap-1.5">
                        {a.identifier || "—"}
                        {a.hasPassword && (
                          <Lock
                            className="h-3 w-3 text-emerald-400/70"
                            aria-label="Senha guardada"
                          />
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ACCESS_STATUS_STYLES[a.status]}`}
                      >
                        {ACCESS_STATUS_LABELS[a.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {a.url ? (
                        <a
                          href={a.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          abrir
                        </a>
                      ) : (
                        <span className="text-navy-100/30">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showForm && (
        <Modal title="Novo acesso" onClose={() => setShowForm(false)}>
          <AccessForm
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              fetchData();
            }}
          />
        </Modal>
      )}
      {editing && (
        <Modal title="Editar acesso" onClose={() => setEditing(null)}>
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
          <AccessForm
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
