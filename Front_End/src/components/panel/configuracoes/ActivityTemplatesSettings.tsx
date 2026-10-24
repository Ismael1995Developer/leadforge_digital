"use client";

import { useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  APPROVAL_TYPES,
  APPROVAL_TYPE_LABELS,
} from "@backend/lib/tarefas/types";
import type { ApprovalType } from "@backend/lib/tarefas/types";

interface ServiceOption {
  id: string;
  name: string;
}
interface RoleOption {
  id: string;
  name: string;
}
interface ActivityTemplateRow {
  id: string;
  title: string;
  description: string | null;
  dayOffset: number;
  teamRoleId: string | null;
  dependsOnId: string | null;
  slaHours: number | null;
  approvalType: ApprovalType;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";
const chipCls =
  "inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-normal text-navy-100/60";

const EMPTY_FORM = {
  title: "",
  description: "",
  dayOffset: "0",
  teamRoleId: "",
  dependsOnId: "",
  slaHours: "",
  approvalType: "NONE" as ApprovalType,
};

export function ActivityTemplatesSettings() {
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [serviceId, setServiceId] = useState("");
  const [templates, setTemplates] = useState<ActivityTemplateRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/servicos")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (j) =>
          j?.services &&
          setServices(
            (j.services as ServiceOption[]).map((s) => ({
              id: s.id,
              name: s.name,
            })),
          ),
      )
      .catch(() => {});
    fetch("/api/painel/papeis")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.roles && setRoles(j.roles))
      .catch(() => {});
  }, []);

  const fetchTemplates = (sid: string) => {
    if (!sid) {
      setTemplates([]);
      return;
    }
    setLoading(true);
    fetch(`/api/painel/servicos/${sid}/atividades`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.templates && setTemplates(j.templates))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchTemplates(serviceId);
    setCreating(false);
    setEditingId(null);
  }, [serviceId]);

  const startCreate = () => {
    setCreating(true);
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
  };

  const startEdit = (t: ActivityTemplateRow) => {
    setEditingId(t.id);
    setCreating(false);
    setForm({
      title: t.title,
      description: t.description ?? "",
      dayOffset: String(t.dayOffset),
      teamRoleId: t.teamRoleId ?? "",
      dependsOnId: t.dependsOnId ?? "",
      slaHours: t.slaHours != null ? String(t.slaHours) : "",
      approvalType: t.approvalType,
    });
    setError(null);
  };

  const cancel = () => {
    setCreating(false);
    setEditingId(null);
    setError(null);
  };

  const save = async () => {
    if (!form.title.trim()) {
      setError("Informe o título da atividade");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const url = editingId
        ? `/api/painel/servicos/${serviceId}/atividades/${editingId}`
        : `/api/painel/servicos/${serviceId}/atividades`;
      const res = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title.trim(),
          description: form.description,
          dayOffset: Number(form.dayOffset) || 0,
          teamRoleId: form.teamRoleId,
          dependsOnId: form.dependsOnId,
          slaHours: form.slaHours ? Number(form.slaHours) : null,
          approvalType: form.approvalType,
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Erro ao salvar");
      }
      cancel();
      fetchTemplates(serviceId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("Excluir esta atividade do modelo de execução?"))
      return;
    await fetch(`/api/painel/servicos/${serviceId}/atividades/${id}`, {
      method: "DELETE",
    });
    fetchTemplates(serviceId);
  };

  const isEditing = creating || editingId;
  const roleName = (id: string | null) => roles.find((r) => r.id === id)?.name;
  const templateTitle = (id: string | null) =>
    templates.find((t) => t.id === id)?.title;

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <label className={labelCls} htmlFor="activityServiceId">
          Serviço
        </label>
        <select
          id="activityServiceId"
          className={inputCls}
          value={serviceId}
          onChange={(e) => setServiceId(e.target.value)}
        >
          <option value="" className="bg-navy-950">
            Selecione um serviço...
          </option>
          {services.map((s) => (
            <option key={s.id} value={s.id} className="bg-navy-950">
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {serviceId && loading && (
        <div className="flex items-center gap-2 text-sm text-navy-100/40">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando atividades...
        </div>
      )}

      {serviceId && !loading && !isEditing && (
        <>
          {templates.length === 0 && (
            <p className="text-sm text-navy-100/40">
              Nenhuma atividade cadastrada pra este serviço ainda.
            </p>
          )}
          {templates.map((t) => (
            <div
              key={t.id}
              className="rounded-xl border border-white/10 bg-white/[0.02] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-orange-300">
                      D+{t.dayOffset}
                    </span>
                    <h3 className="truncate text-sm font-semibold text-white">
                      {t.title}
                    </h3>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {t.teamRoleId && (
                      <span className={chipCls}>{roleName(t.teamRoleId)}</span>
                    )}
                    {t.dependsOnId && (
                      <span className={chipCls}>
                        depende de: {templateTitle(t.dependsOnId)}
                      </span>
                    )}
                    {t.slaHours != null && (
                      <span className={chipCls}>SLA {t.slaHours}h</span>
                    )}
                    {t.approvalType !== "NONE" && (
                      <span className={chipCls}>
                        {APPROVAL_TYPE_LABELS[t.approvalType]}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startEdit(t)}
                    title="Editar"
                    className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(t.id)}
                    title="Excluir"
                    className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-2 rounded-lg border border-dashed border-white/15 px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:border-orange-400/40 hover:text-orange-300"
          >
            <Plus className="h-4 w-4" /> Nova atividade
          </button>
        </>
      )}

      {serviceId && isEditing && (
        <div className="space-y-4 rounded-xl border border-orange-400/20 bg-orange-500/[0.03] p-5">
          <h3 className="text-sm font-semibold text-white">
            {creating ? "Nova atividade" : "Editar atividade"}
          </h3>
          <div>
            <label className={labelCls}>Título</label>
            <input
              className={inputCls}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Ex: Enviar formulário de acesso"
            />
          </div>
          <div>
            <label className={labelCls}>Descrição</label>
            <textarea
              rows={2}
              className={`${inputCls} resize-none`}
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls}>
                Prazo (dias a partir do início do contrato)
              </label>
              <input
                type="number"
                min={0}
                className={inputCls}
                value={form.dayOffset}
                onChange={(e) =>
                  setForm({ ...form, dayOffset: e.target.value })
                }
              />
            </div>
            <div>
              <label className={labelCls}>SLA (horas, opcional)</label>
              <input
                type="number"
                min={0}
                className={inputCls}
                value={form.slaHours}
                onChange={(e) => setForm({ ...form, slaHours: e.target.value })}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Função responsável</label>
              <select
                className={inputCls}
                value={form.teamRoleId}
                onChange={(e) =>
                  setForm({ ...form, teamRoleId: e.target.value })
                }
              >
                <option value="" className="bg-navy-950">
                  Sem função definida
                </option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id} className="bg-navy-950">
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Depende de</label>
              <select
                className={inputCls}
                value={form.dependsOnId}
                onChange={(e) =>
                  setForm({ ...form, dependsOnId: e.target.value })
                }
              >
                <option value="" className="bg-navy-950">
                  Sem dependência
                </option>
                {templates
                  .filter((t) => t.id !== editingId)
                  .map((t) => (
                    <option key={t.id} value={t.id} className="bg-navy-950">
                      {t.title}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Tipo de aprovação</label>
            <select
              className={inputCls}
              value={form.approvalType}
              onChange={(e) =>
                setForm({
                  ...form,
                  approvalType: e.target.value as ApprovalType,
                })
              }
            >
              {APPROVAL_TYPES.map((a) => (
                <option key={a} value={a} className="bg-navy-950">
                  {APPROVAL_TYPE_LABELS[a]}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={cancel}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
            >
              <X className="h-4 w-4" /> Cancelar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Salvando..." : "Salvar atividade"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
