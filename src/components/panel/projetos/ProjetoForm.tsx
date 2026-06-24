"use client";

import { useEffect, useMemo, useState } from "react";
import { Paperclip } from "lucide-react";
import {
  PROJECT_FLOWS,
  PROJECT_FLOW_IDS,
  SERVICE_TYPES,
  CONCESSIONARIAS,
  resolveFields,
  resolveStages,
  getServiceType,
  type FieldDef,
  type Uf,
} from "@/lib/projetos/config";
import { PRIORITY_LABELS, type Priority } from "@/lib/tarefas/types";
import type { ProjectDTO } from "@/lib/projetos/types";

interface ClientOption {
  id: string;
  companyName: string;
}

const UFS: Uf[] = ["RS", "SC", "SP"];
const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-cyan-400/60 focus:outline-none focus:ring-1 focus:ring-cyan-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface ProjetoFormProps {
  initial?: ProjectDTO;
  defaultServiceType?: string;
  onSuccess: () => void;
  onCancel: () => void;
}

/** Renderiza um campo dinâmico do schema do serviço. */
function DynamicField({
  field,
  value,
  onChange,
}: {
  field: FieldDef;
  value: unknown;
  onChange: (v: string) => void;
}) {
  const v = value == null ? "" : String(value);

  if (field.type === "textarea") {
    return (
      <textarea
        rows={2}
        className={`${inputCls} resize-none`}
        placeholder={field.placeholder}
        value={v}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  if (field.type === "select") {
    return (
      <select
        className={inputCls}
        value={v}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="" className="bg-navy-950">
          Selecione...
        </option>
        {field.options?.map((o) => (
          <option key={o.value} value={o.value} className="bg-navy-950">
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === "file") {
    // Upload real vira ProjectDocument (próxima fase). Por ora: link/observação.
    return (
      <div className="flex items-center gap-2">
        <Paperclip className="h-4 w-4 shrink-0 text-navy-100/30" />
        <input
          className={inputCls}
          placeholder="Link do arquivo ou observação"
          value={v}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }
  return (
    <div className="relative">
      <input
        type={
          field.type === "number"
            ? "number"
            : field.type === "date"
              ? "date"
              : "text"
        }
        className={inputCls}
        placeholder={field.placeholder}
        value={v}
        onChange={(e) => onChange(e.target.value)}
      />
      {field.unit && (
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-navy-100/40">
          {field.unit}
        </span>
      )}
    </div>
  );
}

export function ProjetoForm({
  initial,
  defaultServiceType,
  onSuccess,
  onCancel,
}: ProjetoFormProps) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Top-level
  const [title, setTitle] = useState(initial?.title ?? "");
  const [serviceType, setServiceType] = useState(
    initial?.serviceType ?? defaultServiceType ?? SERVICE_TYPES[0].id,
  );
  const [uf, setUf] = useState<string>(initial?.uf ?? "");
  const [concessionaria, setConcessionaria] = useState(
    initial?.concessionaria ?? "",
  );
  const [clientId, setClientId] = useState(initial?.clientId ?? "");
  const [code, setCode] = useState(initial?.code ?? "");
  const [priority, setPriority] = useState<Priority>(
    (initial?.priority as Priority) ?? "MEDIUM",
  );
  const [dueDate, setDueDate] = useState(
    initial?.dueDate ? initial.dueDate.slice(0, 10) : "",
  );
  const [data, setData] = useState<Record<string, unknown>>(
    initial?.data ?? {},
  );

  // Carrega clientes para o vínculo.
  useEffect(() => {
    fetch("/api/painel/clientes?page=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.clients) {
          setClients(
            j.clients.map((c: { id: string; companyName: string }) => ({
              id: c.id,
              companyName: c.companyName,
            })),
          );
        }
      })
      .catch(() => {});
  }, []);

  const flowId = getServiceType(serviceType)?.flow;
  const flowName = flowId ? PROJECT_FLOWS[flowId].name : "";

  // Campos dinâmicos (mudam com tipo + concessionária).
  const fields = useMemo(
    () => resolveFields(serviceType, concessionaria || null),
    [serviceType, concessionaria],
  );
  // Etapas resultantes (preview de "muda o tipo → mudam os status").
  const stages = useMemo(
    () => resolveStages(serviceType, concessionaria || null),
    [serviceType, concessionaria],
  );

  // Agrupa campos por `group` preservando a ordem.
  const groups = useMemo(() => {
    const map = new Map<string, FieldDef[]>();
    for (const f of fields) {
      const g = f.group ?? "Outros";
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(f);
    }
    return Array.from(map.entries());
  }, [fields]);

  const concessOptions = useMemo(
    () => CONCESSIONARIAS.filter((c) => !uf || c.uf === uf),
    [uf],
  );

  const setField = (name: string, value: string) =>
    setData((prev) => ({ ...prev, [name]: value }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    if (title.trim().length < 2) {
      setServerError("Informe um título.");
      return;
    }
    setSubmitting(true);

    const payload = {
      title: title.trim(),
      serviceType,
      uf: uf || undefined,
      concessionaria: concessionaria || undefined,
      clientId: clientId || undefined,
      code: code || undefined,
      priority,
      dueDate: dueDate || undefined,
      data,
    };

    try {
      const res = await fetch(
        isEdit ? `/api/painel/projetos/${initial!.id}` : "/api/painel/projetos",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar projeto");
      onSuccess();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Erro ao salvar");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {/* Identificação */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className={labelCls}>Título *</label>
          <input
            className={inputCls}
            placeholder="Ex.: Microgeração 8kWp — Sítio do João"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div>
          <label className={labelCls}>Código</label>
          <input
            className={inputCls}
            placeholder="PRJ-0001"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
      </div>

      {/* Tipo de projeto → muda etapas e campos */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Tipo de projeto *</label>
          <select
            className={inputCls}
            value={serviceType}
            onChange={(e) => setServiceType(e.target.value)}
          >
            {PROJECT_FLOW_IDS.map((fid) => (
              <optgroup key={fid} label={PROJECT_FLOWS[fid].name}>
                {SERVICE_TYPES.filter((s) => s.flow === fid).map((s) => (
                  <option key={s.id} value={s.id} className="bg-navy-950">
                    {s.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-cyan-400/70">
            Fluxo: {flowName} · {stages.length} etapas
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>UF</label>
            <select
              className={inputCls}
              value={uf}
              onChange={(e) => {
                setUf(e.target.value);
                setConcessionaria("");
              }}
            >
              <option value="" className="bg-navy-950">
                —
              </option>
              {UFS.map((u) => (
                <option key={u} value={u} className="bg-navy-950">
                  {u}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Concessionária</label>
            <select
              className={inputCls}
              value={concessionaria}
              onChange={(e) => setConcessionaria(e.target.value)}
            >
              <option value="" className="bg-navy-950">
                —
              </option>
              {concessOptions.map((c) => (
                <option key={c.sigla} value={c.sigla} className="bg-navy-950">
                  {c.nome}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className={labelCls}>Cliente</label>
          <select
            className={inputCls}
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
          >
            <option value="" className="bg-navy-950">
              Sem cliente
            </option>
            {clients.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {c.companyName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Prioridade</label>
          <select
            className={inputCls}
            value={priority}
            onChange={(e) => setPriority(e.target.value as Priority)}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p} className="bg-navy-950">
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Prazo</label>
          <input
            type="date"
            className={inputCls}
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>
      </div>

      {/* Campos dinâmicos por grupo */}
      {groups.map(([group, gfields]) => (
        <div key={group}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
            {group}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {gfields.map((f) => (
              <div
                key={f.name}
                className={f.type === "textarea" ? "sm:col-span-2" : ""}
              >
                <label className={labelCls}>
                  {f.label}
                  {f.required && " *"}
                </label>
                <DynamicField
                  field={f}
                  value={data[f.name]}
                  onChange={(v) => setField(f.name, v)}
                />
              </div>
            ))}
          </div>
        </div>
      ))}

      {serverError && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {serverError}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-gradient-to-r from-cyan-500 to-cyan-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {submitting ? "Salvando..." : isEdit ? "Salvar" : "Criar projeto"}
        </button>
      </div>
    </form>
  );
}
