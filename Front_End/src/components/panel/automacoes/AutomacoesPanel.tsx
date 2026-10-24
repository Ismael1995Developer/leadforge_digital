"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import {
  Zap,
  Plus,
  Play,
  ExternalLink,
  History,
  Pencil,
  Trash2,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { AutomationForm } from "./AutomationForm";
import type { AutomationDTO } from "@backend/lib/automacoes/types";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";

interface N8nInfo {
  configured: boolean;
  connected: boolean;
  baseUrl: string;
  workflows: { id: string; name: string }[];
  error?: string;
}
interface RunDTO {
  id: string;
  status: string;
  source: string | null;
  error: string | null;
  runAt: string;
}

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

function StatusBadge({ a }: { a: AutomationDTO }) {
  const s = a.n8nStatus ?? (a.lastRun ? a.lastRun.status : null);
  if (!s) return <span className="text-xs text-navy-100/30">—</span>;
  const map: Record<string, string> = {
    success: "bg-emerald-500/15 text-emerald-300",
    error: "bg-red-500/15 text-red-300",
    running: "bg-amber-500/15 text-amber-300",
    triggered: "bg-cyan-500/15 text-cyan-300",
  };
  const label: Record<string, string> = {
    success: "OK",
    error: "Erro",
    running: "Rodando",
    triggered: "Disparado",
  };
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] ${map[s] ?? "bg-white/10 text-navy-100/60"}`}
    >
      {label[s] ?? s}
      {a.n8nStatus && <span className="ml-1 opacity-60">· N8N</span>}
    </span>
  );
}

export function AutomacoesPanel({
  space,
  isAdmin,
}: {
  space: SpaceConfig;
  isAdmin: boolean;
}) {
  const [automations, setAutomations] = useState<AutomationDTO[]>([]);
  const [n8n, setN8n] = useState<N8nInfo>({
    configured: false,
    connected: false,
    baseUrl: "",
    workflows: [],
  });
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AutomationDTO | null>(null);
  const [runsFor, setRunsFor] = useState<AutomationDTO | null>(null);
  const [runs, setRuns] = useState<RunDTO[]>([]);

  const fetchData = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const [ra, rn] = await Promise.all([
        fetch("/api/painel/automacoes"),
        fetch("/api/painel/automacoes/n8n"),
      ]);
      if (ra.ok) setAutomations((await ra.json()).automations ?? []);
      if (rn.ok) {
        const j = await rn.json();
        setN8n({
          configured: j.configured,
          connected: j.connected,
          baseUrl: j.baseUrl ?? "",
          workflows: j.workflows ?? [],
          error: j.error,
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const executar = async (id: string) => {
    setBusyId(id);
    try {
      await fetch(`/api/painel/automacoes/${id}/executar`, { method: "POST" });
      await fetchData();
    } finally {
      setBusyId(null);
    }
  };

  const openRuns = async (a: AutomationDTO) => {
    setRunsFor(a);
    setRuns([]);
    const res = await fetch(`/api/painel/automacoes/${a.id}/runs`);
    if (res.ok) setRuns((await res.json()).runs ?? []);
  };

  const remove = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/automacoes/${id}`, { method: "DELETE" });
    fetchData();
  };

  const banner = !n8n.configured
    ? {
        cls: "border-amber-500/30 bg-amber-500/10 text-amber-200",
        text: "N8N não conectado — configure a URL e a API key em Configurações para monitorar status. Você já pode cadastrar automações e disparar por webhook.",
      }
    : !n8n.connected
      ? {
          cls: "border-red-500/30 bg-red-500/10 text-red-200",
          text:
            n8n.error ??
            "N8N configurado, mas não respondeu — verifique a API key e a URL.",
        }
      : null;

  return (
    <PanelPage>
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Zap className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Automações</h1>
          {n8n.connected && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
              N8N conectado
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          <Plus className="h-4 w-4" />
          Nova automação
        </button>
      </div>

      {banner && (
        <div
          className={`mb-4 rounded-lg border px-4 py-3 text-sm ${banner.cls}`}
        >
          <div>{banner.text}</div>
          <a
            href="/dashboard/configuracoes"
            className="mt-1 inline-block text-xs font-semibold underline underline-offset-2"
          >
            Configurar e testar conexão
          </a>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando...
          </div>
        ) : automations.length === 0 ? (
          <div className="p-12 text-center">
            <Zap className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhuma automação. Cadastre a primeira (ex.: lead novo → CRM).
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">Automação</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Última</th>
                  <th className="px-4 py-3 text-right font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {automations.map((a) => (
                  <tr
                    key={a.id}
                    className={`border-b border-white/5 ${a.active ? "" : "opacity-50"}`}
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{a.name}</p>
                      {a.type && (
                        <span className="text-[11px] uppercase text-navy-100/30">
                          {a.type}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge a={a} />
                    </td>
                    <td className="px-4 py-3 text-xs text-navy-100/50">
                      {a.lastRun ? fmtDateTime(a.lastRun.runAt) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {a.webhookUrl && (
                          <button
                            type="button"
                            onClick={() => executar(a.id)}
                            disabled={busyId === a.id}
                            title="Executar agora"
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 px-2.5 py-1 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10 disabled:opacity-50"
                          >
                            <Play className="h-3.5 w-3.5" />
                            {busyId === a.id ? "..." : "Executar"}
                          </button>
                        )}
                        {a.n8nWorkflowId && n8n.baseUrl && (
                          <a
                            href={`${n8n.baseUrl}/workflow/${a.n8nWorkflowId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir no N8N"
                            className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => openRuns(a)}
                          title="Histórico"
                          className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                        >
                          <History className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditing(a)}
                          title="Editar"
                          className="rounded-lg border border-white/10 p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showForm && (
        <Modal title="Nova automação" onClose={() => setShowForm(false)}>
          <AutomationForm
            workflows={n8n.workflows}
            isAdmin={isAdmin}
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              fetchData();
            }}
          />
        </Modal>
      )}
      {editing && (
        <Modal title="Editar automação" onClose={() => setEditing(null)}>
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
          <AutomationForm
            initial={editing}
            workflows={n8n.workflows}
            isAdmin={isAdmin}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchData();
            }}
          />
        </Modal>
      )}
      {runsFor && (
        <Modal
          title={`Histórico — ${runsFor.name}`}
          onClose={() => setRunsFor(null)}
        >
          {runs.length === 0 ? (
            <p className="py-6 text-center text-sm text-navy-100/40">
              Sem execuções registradas ainda.
            </p>
          ) : (
            <div className="space-y-2">
              {runs.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-sm"
                >
                  <div>
                    <span
                      className={`mr-2 rounded-full px-2 py-0.5 text-[11px] ${
                        r.status === "error"
                          ? "bg-red-500/15 text-red-300"
                          : r.status === "success"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-cyan-500/15 text-cyan-300"
                      }`}
                    >
                      {r.status}
                    </span>
                    {r.source && (
                      <span className="text-[11px] text-navy-100/30">
                        via {r.source}
                      </span>
                    )}
                    {r.error && (
                      <p className="mt-1 text-xs text-red-300/80">{r.error}</p>
                    )}
                  </div>
                  <span className="shrink-0 text-xs text-navy-100/50">
                    {fmtDateTime(r.runAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
    </PanelPage>
  );
}
