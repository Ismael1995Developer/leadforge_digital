"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { Package, Plus, Trash2, Layers } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { ServicoForm } from "./ServicoForm";
import { ComboForm } from "./ComboForm";
import {
  SERVICE_TYPE_LABELS,
  COMBO_STATUS_LABELS,
  type ServiceDTO,
  type ComboDTO,
  type ComercialStats,
} from "@/lib/comercial/types";
import type { SpaceConfig } from "@/lib/spaces/config";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function priceLabel(item: {
  idealPrice: number | null;
  minPrice: number | null;
  priceNote: string | null;
}): string {
  if (item.priceNote) return item.priceNote;
  const v = item.idealPrice ?? item.minPrice;
  return v != null ? brl.format(v) : "—";
}

type Tab = "servicos" | "combos";

export function Comercial({ space }: { space: SpaceConfig }) {
  const [tab, setTab] = useState<Tab>("servicos");
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [combos, setCombos] = useState<ComboDTO[]>([]);
  const [stats, setStats] = useState<ComercialStats | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

  const [newService, setNewService] = useState(false);
  const [editService, setEditService] = useState<ServiceDTO | null>(null);
  const [newCombo, setNewCombo] = useState(false);
  const [editCombo, setEditCombo] = useState<ComboDTO | null>(null);

  const fetchAll = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const [rs, rc] = await Promise.all([
        fetch("/api/painel/servicos"),
        fetch("/api/painel/combos"),
      ]);
      if (rs.ok) {
        const j = await rs.json();
        setServices(j.services ?? []);
        setStats(j.stats ?? null);
      }
      if (rc.ok) {
        const j = await rc.json();
        setCombos(j.combos ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const serviceRefs = services.map((s) => ({ id: s.id, name: s.name }));

  const deleteService = async (id: string) => {
    setEditService(null);
    await fetch(`/api/painel/servicos/${id}`, { method: "DELETE" });
    fetchAll();
  };
  const deleteCombo = async (id: string) => {
    setEditCombo(null);
    await fetch(`/api/painel/combos/${id}`, { method: "DELETE" });
    fetchAll();
  };

  const statCards = [
    { label: "Serviços", value: stats?.services ?? 0 },
    { label: "Combos", value: stats?.combos ?? 0 },
    { label: "Combos ativos", value: stats?.activeCombos ?? 0 },
  ];

  const tabBtn = (key: Tab, label: string) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
        tab === key
          ? "bg-white/10 text-white"
          : "text-navy-100/60 hover:bg-white/5 hover:text-white"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Package className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Comercial</h1>
        </div>
        <button
          type="button"
          onClick={() =>
            tab === "servicos" ? setNewService(true) : setNewCombo(true)
          }
          className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          <Plus className="h-4 w-4" />
          {tab === "servicos" ? "Novo serviço" : "Novo combo"}
        </button>
      </div>

      {/* Stats */}
      <div className="mb-6 grid grid-cols-3 gap-3">
        {statCards.map((c) => (
          <div
            key={c.label}
            className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
          >
            <p className="text-2xl font-bold text-white">{c.value}</p>
            <p className="text-xs text-navy-100/50">{c.label}</p>
          </div>
        ))}
      </div>

      {/* Abas */}
      <div className="mb-4 flex gap-2">
        {tabBtn("servicos", "Serviços")}
        {tabBtn("combos", "Combos")}
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando catálogo...</p>
      ) : tab === "servicos" ? (
        <div className="overflow-hidden rounded-xl border border-white/10">
          {services.length === 0 ? (
            <div className="p-12 text-center">
              <Package className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
              <p className="text-sm text-navy-100/50">
                Nenhum serviço ainda. Crie o primeiro!
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                  <tr>
                    <th className="px-4 py-3 font-medium">Serviço</th>
                    <th className="px-4 py-3 font-medium">Categoria</th>
                    <th className="px-4 py-3 font-medium">Tipo</th>
                    <th className="px-4 py-3 font-medium">Preço</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => setEditService(s)}
                      className={`cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5 ${
                        s.active ? "" : "opacity-50"
                      }`}
                    >
                      <td className="px-4 py-3 font-medium text-white">
                        {s.name}
                      </td>
                      <td className="px-4 py-3 text-navy-100/60">
                        {s.category || "—"}
                      </td>
                      <td className="px-4 py-3 text-navy-100/60">
                        {SERVICE_TYPE_LABELS[s.type]}
                      </td>
                      <td className="px-4 py-3 text-navy-100/60">
                        {priceLabel(s)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {combos.length === 0 ? (
            <div className="col-span-full rounded-xl border border-white/10 p-12 text-center">
              <Layers className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
              <p className="text-sm text-navy-100/50">
                Nenhum combo ainda. Crie o primeiro!
              </p>
            </div>
          ) : (
            combos.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setEditCombo(c)}
                className="rounded-xl border border-white/10 bg-white/5 p-4 text-left transition-colors hover:border-orange-400/40 hover:bg-white/10"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-white">{c.name}</h3>
                  <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-navy-100/60">
                    {COMBO_STATUS_LABELS[c.status]}
                  </span>
                </div>
                {c.audience && (
                  <p className="text-xs text-navy-100/50">{c.audience}</p>
                )}
                <p className={`mt-2 text-sm font-medium ${space.accent.text}`}>
                  {priceLabel(c)}
                </p>
                <p className="mt-1 text-[11px] text-navy-100/40">
                  {c.services.length} serviço
                  {c.services.length !== 1 ? "s" : ""}
                </p>
              </button>
            ))
          )}
        </div>
      )}

      {/* Modais */}
      {newService && (
        <Modal title="Novo serviço" onClose={() => setNewService(false)}>
          <ServicoForm
            onCancel={() => setNewService(false)}
            onSuccess={() => {
              setNewService(false);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {editService && (
        <Modal title="Editar serviço" onClose={() => setEditService(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => deleteService(editService.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <ServicoForm
            initial={editService}
            onCancel={() => setEditService(null)}
            onSuccess={() => {
              setEditService(null);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {newCombo && (
        <Modal title="Novo combo" onClose={() => setNewCombo(false)}>
          <ComboForm
            services={serviceRefs}
            onCancel={() => setNewCombo(false)}
            onSuccess={() => {
              setNewCombo(false);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {editCombo && (
        <Modal title="Editar combo" onClose={() => setEditCombo(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => deleteCombo(editCombo.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <ComboForm
            initial={editCombo}
            services={serviceRefs}
            onCancel={() => setEditCombo(null)}
            onSuccess={() => {
              setEditCombo(null);
              fetchAll();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
