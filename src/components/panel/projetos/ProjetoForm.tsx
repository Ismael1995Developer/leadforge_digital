"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Loader2, Paperclip, Trash2, Upload } from "lucide-react";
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
import type { ProjectDTO, ProjectDocumentDTO } from "@/lib/projetos/types";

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

interface FileProps {
  canUpload: boolean;
  documents: ProjectDocumentDTO[];
  uploadingKind: string | null;
  onUpload?: (kind: string, file: File) => void;
  onDeleteDoc?: (docId: string) => void;
}

/** Campo de arquivo: upload real (modo edição) ou link/observação (criação). */
function FileField({
  field,
  value,
  onChange,
  canUpload,
  documents,
  uploading,
  onUpload,
  onDeleteDoc,
}: {
  field: FieldDef;
  value: string;
  onChange: (v: string) => void;
  canUpload: boolean;
  documents: ProjectDocumentDTO[];
  uploading: boolean;
  onUpload: (file: File) => void;
  onDeleteDoc: (docId: string) => void;
}) {
  const mine = documents.filter((d) => d.kind === field.name);

  if (!canUpload) {
    // Antes de salvar o projeto não há onde anexar — guarda link/observação.
    return (
      <div className="flex items-center gap-2">
        <Paperclip className="h-4 w-4 shrink-0 text-navy-100/30" />
        <input
          className={inputCls}
          placeholder="Link/observação (anexe o arquivo após salvar)"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {mine.map((d) => (
        <div
          key={d.id}
          className="flex items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-500/5 px-2 py-1.5"
        >
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <a
            href={d.downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 truncate text-xs text-cyan-200 hover:underline"
          >
            {d.fileName ?? "arquivo"}
          </a>
          <a
            href={d.downloadUrl}
            download
            className="text-navy-100/40 hover:text-white"
            aria-label="Baixar"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={() => onDeleteDoc(d.id)}
            className="text-navy-100/40 hover:text-red-400"
            aria-label="Remover"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-white/15 px-3 py-2 text-xs text-navy-100/60 transition-colors hover:border-cyan-400/40 hover:text-white">
        {uploading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Upload className="h-4 w-4" />
        )}
        {uploading ? "Enviando..." : "Buscar arquivo..."}
        <input
          type="file"
          className="hidden"
          disabled={uploading}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUpload(f);
            e.target.value = "";
          }}
        />
      </label>
    </div>
  );
}

/** Renderiza um campo dinâmico do schema do serviço. */
function DynamicField({
  field,
  value,
  onChange,
  fileProps,
}: {
  field: FieldDef;
  value: unknown;
  onChange: (v: string) => void;
  fileProps?: FileProps;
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
    return (
      <FileField
        field={field}
        value={v}
        onChange={onChange}
        canUpload={fileProps?.canUpload ?? false}
        documents={fileProps?.documents ?? []}
        uploading={fileProps?.uploadingKind === field.name}
        onUpload={(f) => fileProps?.onUpload?.(field.name, f)}
        onDeleteDoc={(id) => fileProps?.onDeleteDoc?.(id)}
      />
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

  // Documentos anexados (upload real disponível no modo edição).
  const [documents, setDocuments] = useState<ProjectDocumentDTO[]>([]);
  const [uploadingKind, setUploadingKind] = useState<string | null>(null);

  const fetchDocs = useCallback(async () => {
    if (!initial?.id) return;
    const res = await fetch(`/api/painel/projetos/${initial.id}/documentos`);
    if (res.ok) {
      const j = await res.json();
      setDocuments(j.documents ?? []);
    }
  }, [initial?.id]);

  useEffect(() => {
    fetchDocs();
  }, [fetchDocs]);

  const uploadDoc = async (kind: string, file: File, label?: string) => {
    if (!initial?.id) return;
    setUploadingKind(kind);
    setServerError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", kind);
      if (label) fd.append("label", label);
      const res = await fetch(`/api/painel/projetos/${initial.id}/documentos`, {
        method: "POST",
        body: fd,
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Falha no upload");
      }
      await fetchDocs();
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Falha no upload");
    } finally {
      setUploadingKind(null);
    }
  };

  const deleteDoc = async (docId: string) => {
    await fetch(`/api/painel/projetos/documentos/${docId}`, {
      method: "DELETE",
    });
    await fetchDocs();
  };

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
                  fileProps={{
                    canUpload: isEdit,
                    documents,
                    uploadingKind,
                    onUpload: uploadDoc,
                    onDeleteDoc: deleteDoc,
                  }}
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
