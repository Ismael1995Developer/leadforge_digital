"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  Paperclip,
  Save,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  PROJECT_FLOWS,
  PROJECT_FLOW_IDS,
  SERVICE_TYPES,
  CONCESSIONARIAS,
  resolveFields,
  resolveStages,
  getServiceType,
  getProjectDocuments,
  type FieldDef,
  type DocumentTemplate,
  type Uf,
} from "@backend/lib/projetos/config";
import { resolveDocFieldValue } from "@backend/lib/projetos/field-aliases";
import { PRIORITY_LABELS, type Priority } from "@backend/lib/tarefas/types";
import type {
  ProjectDTO,
  ProjectDocumentDTO,
} from "@backend/lib/projetos/types";
import {
  AddressFieldset,
  type AddressValues,
} from "@frontend/components/panel/forms/AddressFieldset";

interface ClientOption {
  id: string;
  companyName: string;
}

const UFS: Uf[] = ["RS", "SC", "SP"];
const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-cyan-400/60 focus:outline-none focus:ring-1 focus:ring-cyan-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const DRAFT_KEY = "lf_projeto_draft_new";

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
  /** Modo criação: arquivos selecionados mas ainda não enviados. */
  pendingByKind?: Record<string, File[]>;
  onAddPending?: (kind: string, file: File) => void;
  onRemovePending?: (kind: string, idx: number) => void;
}

/**
 * Campo de arquivo. Em edição faz upload direto; em criação acumula arquivos
 * numa fila local que será enviada após a criação do projeto.
 */
function FileField({
  field,
  value,
  onChange,
  canUpload,
  documents,
  uploading,
  onUpload,
  onDeleteDoc,
  pending,
  onAddPending,
  onRemovePending,
}: {
  field: FieldDef;
  value: string;
  onChange: (v: string) => void;
  canUpload: boolean;
  documents: ProjectDocumentDTO[];
  uploading: boolean;
  onUpload: (file: File) => void;
  onDeleteDoc: (docId: string) => void;
  pending: File[];
  onAddPending: (file: File) => void;
  onRemovePending: (idx: number) => void;
}) {
  const mine = documents.filter((d) => d.kind === field.name);
  const labelText = canUpload
    ? "Buscar arquivo..."
    : "Selecionar arquivo (envio após salvar)";

  return (
    <div className="space-y-1.5">
      {/* Anexos já enviados (modo edição) */}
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

      {/* Pendentes (modo criação) */}
      {pending.map((f, i) => (
        <div
          key={i}
          className="flex items-center gap-2 rounded-lg border border-orange-400/20 bg-orange-500/5 px-2 py-1.5"
        >
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-orange-300" />
          <span className="flex-1 truncate text-xs text-orange-100/90">
            {f.name}
          </span>
          <span className="rounded-full bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-medium text-orange-300">
            pendente
          </span>
          <button
            type="button"
            onClick={() => onRemovePending(i)}
            className="text-navy-100/40 hover:text-red-400"
            aria-label="Remover"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}

      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-white/15 px-3 py-2 text-xs text-navy-100/60 transition-colors hover:border-cyan-400/40 hover:text-white">
        {uploading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Upload className="h-4 w-4" />
        )}
        {uploading ? "Enviando..." : labelText}
        <input
          type="file"
          className="hidden"
          disabled={uploading}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) {
              if (canUpload) onUpload(f);
              else onAddPending(f);
            }
            e.target.value = "";
          }}
        />
      </label>

      {/* Link/observação opcional em ambos os modos */}
      <input
        className={`${inputCls} text-xs`}
        placeholder="Link ou observação (opcional)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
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
  onChange: (v: string | boolean) => void;
  fileProps?: FileProps;
}) {
  const v = value == null ? "" : String(value);

  if (field.type === "checkbox") {
    const checked = value === true || value === "true";
    return (
      <label className="flex cursor-pointer items-start gap-2 py-1 text-sm text-navy-100/80">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-cyan-500"
        />
        <span>{field.label}</span>
      </label>
    );
  }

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
        pending={fileProps?.pendingByKind?.[field.name] ?? []}
        onAddPending={(f) => fileProps?.onAddPending?.(field.name, f)}
        onRemovePending={(i) => fileProps?.onRemovePending?.(field.name, i)}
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

interface UploadedTemplate {
  id: string;
  docId: string;
  concessionaria: string | null;
  label: string | null;
  fileName: string;
  createdAt: string;
}

/** Lista as tags esperadas no modelo .docx (convenção: tag = nome do campo). */
function templateTags(template: DocumentTemplate): string[] {
  const tags: string[] = [];
  for (const f of template.fields) {
    if (f.type === "file") continue;
    if (f.type === "select" && f.options) {
      for (const o of f.options) tags.push(`${f.name}_${o.value}`);
    } else {
      tags.push(f.name);
    }
  }
  return tags;
}

/**
 * Gerador do documento OFICIAL: baixa o .docx preenchido e gerencia os modelos
 * (.docx com tags) por concessionária — parte dinâmica (upload sem deploy).
 * Só aparece no modo edição (usa os dados JÁ SALVOS do projeto).
 */
function DocumentGenerator({
  template,
  projectId,
  concessionaria,
}: {
  template: DocumentTemplate;
  projectId: string;
  concessionaria: string | null;
}) {
  const [uploads, setUploads] = useState<UploadedTemplate[]>([]);
  const [uploading, setUploading] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchUploads = useCallback(async () => {
    const res = await fetch(
      `/api/painel/projetos/modelos?docId=${template.id}`,
    );
    if (res.ok) {
      const j = await res.json();
      setUploads(j.templates ?? []);
    }
  }, [template.id]);

  useEffect(() => {
    fetchUploads();
  }, [fetchUploads]);

  // Modelos que valem para esta concessionária (específico) ou genéricos.
  const relevant = uploads.filter(
    (u) => u.concessionaria === concessionaria || u.concessionaria === null,
  );
  const canDownload = Boolean(template.docxTemplate) || relevant.length > 0;

  const upload = async (file: File, generic: boolean) => {
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("docId", template.id);
      if (!generic && concessionaria)
        fd.append("concessionaria", concessionaria);
      const res = await fetch("/api/painel/projetos/modelos", {
        method: "POST",
        body: fd,
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Falha no upload do modelo");
      }
      await fetchUploads();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha no upload");
    } finally {
      setUploading(false);
    }
  };

  const removeModel = async (id: string) => {
    await fetch(`/api/painel/projetos/modelos/${id}`, { method: "DELETE" });
    await fetchUploads();
  };

  const tags = templateTags(template);

  return (
    <div className="space-y-3 rounded-xl border border-cyan-400/15 bg-cyan-500/[0.03] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-navy-100/70">
          <FileText className="h-4 w-4 text-cyan-400" />
          Documento oficial (.docx)
        </div>
        {canDownload ? (
          <div className="flex items-center gap-2">
            <a
              href={`/api/painel/projetos/${projectId}/docx/${template.id}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-cyan-400 px-3 py-1.5 text-xs font-semibold text-white shadow transition-transform hover:scale-[1.03]"
              title="Baixar como Word (.docx)"
            >
              <Download className="h-3.5 w-3.5" />
              DOC
            </a>
            <a
              href={`/api/painel/projetos/${projectId}/docx/${template.id}?format=pdf`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 px-3 py-1.5 text-xs font-semibold text-cyan-300 transition-colors hover:bg-cyan-500/10"
              title="Baixar como PDF"
            >
              <Download className="h-3.5 w-3.5" />
              PDF
            </a>
          </div>
        ) : (
          <span className="text-[11px] text-navy-100/40">
            Envie um modelo .docx com tags para gerar
          </span>
        )}
      </div>

      <p className="text-[11px] text-navy-100/40">
        Gera a partir dos dados <strong>já salvos</strong>. Salve o projeto
        antes de baixar.
        {template.docxTemplate && " Modelo padrão embutido disponível."}
      </p>

      <div className="flex flex-wrap gap-3 text-[11px]">
        <button
          type="button"
          onClick={() => setShowModels((v) => !v)}
          className="text-cyan-300/80 hover:text-cyan-200"
        >
          {showModels ? "▾" : "▸"} Modelos{" "}
          {relevant.length > 0 && `(${relevant.length})`}
        </button>
        <button
          type="button"
          onClick={() => setShowTags((v) => !v)}
          className="inline-flex items-center gap-1 text-navy-100/50 hover:text-white"
        >
          <Tag className="h-3 w-3" />
          {showTags ? "Ocultar" : "Ver"} tags do modelo
        </button>
      </div>

      {showModels && (
        <div className="space-y-2 border-t border-white/5 pt-2">
          {relevant.length > 0 ? (
            relevant.map((u) => (
              <div
                key={u.id}
                className="flex items-center gap-2 rounded-lg border border-white/10 bg-navy-950/40 px-2 py-1.5 text-xs"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                <span className="flex-1 truncate text-navy-100/70">
                  {u.fileName}
                  <span className="ml-1.5 text-navy-100/30">
                    {u.concessionaria ? `· ${u.concessionaria}` : "· todas"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => removeModel(u.id)}
                  className="text-navy-100/40 hover:text-red-400"
                  aria-label="Remover modelo"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          ) : (
            <p className="text-[11px] text-navy-100/30">
              Nenhum modelo enviado{" "}
              {template.docxTemplate && "(usando o embutido)"}.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-white/15 px-2.5 py-1.5 text-[11px] text-navy-100/60 hover:border-cyan-400/40 hover:text-white">
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              {concessionaria ? `Enviar p/ ${concessionaria}` : "Enviar modelo"}
              <input
                type="file"
                accept=".docx"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f, false);
                  e.target.value = "";
                }}
              />
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-white/15 px-2.5 py-1.5 text-[11px] text-navy-100/60 hover:border-cyan-400/40 hover:text-white">
              <Upload className="h-3.5 w-3.5" />
              Enviar p/ todas
              <input
                type="file"
                accept=".docx"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f, true);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
      )}

      {showTags && (
        <div className="border-t border-white/5 pt-2">
          <p className="mb-1.5 text-[11px] text-navy-100/40">
            No .docx do Word, escreva estas tags (com chaves) onde o valor deve
            entrar. Caixas de seleção viram ☒/☐.
          </p>
          <div className="flex flex-wrap gap-1">
            {tags.map((t) => (
              <code
                key={t}
                className="rounded bg-navy-950/60 px-1.5 py-0.5 text-[10px] text-cyan-200/80"
              >
                {`{${t}}`}
              </code>
            ))}
          </div>
        </div>
      )}

      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </div>
  );
}

/** Passo do wizard que preenche um documento da concessionária (Anexo E/F). */
function DocumentStep({
  template,
  getVal,
  setVal,
  projectId,
  concessionaria,
}: {
  template: DocumentTemplate;
  getVal: (name: string) => unknown;
  setVal: (name: string, value: string | boolean) => void;
  projectId?: string;
  concessionaria: string | null;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, FieldDef[]>();
    for (const f of template.fields) {
      const g = f.group ?? "Campos";
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(f);
    }
    return Array.from(map.entries());
  }, [template]);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-sm font-bold text-white">{template.label}</h3>
        {template.description && (
          <p className="text-xs text-navy-100/40">{template.description}</p>
        )}
        <p className="mt-2 text-[11px] text-navy-100/30">
          Campos em cinza claro já foram preenchidos no passo do projeto e serão
          usados automaticamente — basta editar se quiser sobrescrever.
        </p>
      </div>
      {projectId && (
        <DocumentGenerator
          template={template}
          projectId={projectId}
          concessionaria={concessionaria}
        />
      )}
      {groups.map(([group, gfields]) => (
        <div key={group}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
            {group}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {gfields.map((f) => (
              <div
                key={f.name}
                className={
                  f.type === "textarea" || f.type === "checkbox"
                    ? "sm:col-span-2"
                    : ""
                }
              >
                {f.type !== "checkbox" && (
                  <label className={labelCls}>
                    {f.label}
                    {f.required && " *"}
                  </label>
                )}
                <DynamicField
                  field={f}
                  value={getVal(f.name)}
                  onChange={(v) => setVal(f.name, v)}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

interface DraftState {
  title: string;
  serviceType: string;
  uf: string;
  concessionaria: string;
  clientId: string;
  priority: Priority;
  dueDate: string;
  data: Record<string, unknown>;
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
  const [hydrated, setHydrated] = useState(isEdit); // edição não usa rascunho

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
  const [priority, setPriority] = useState<Priority>(
    (initial?.priority as Priority) ?? "MEDIUM",
  );
  const [dueDate, setDueDate] = useState(
    initial?.dueDate ? initial.dueDate.slice(0, 10) : "",
  );
  const [data, setData] = useState<Record<string, unknown>>(
    initial?.data ?? {},
  );

  // Arquivos pendentes (modo criação): kind → File[]; vão para o servidor
  // depois que o POST de criação devolver o id do projeto.
  const [pendingByKind, setPendingByKind] = useState<Record<string, File[]>>(
    {},
  );

  // Wizard "Próximo": passo 0 = dados do projeto; passos seguintes = documentos
  // da concessionária (ex.: Anexo E/F da CPFL).
  const [step, setStep] = useState(0);

  // Carrega rascunho do localStorage (só no modo criação, 1x).
  useEffect(() => {
    if (isEdit) return;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<DraftState>;
        if (d.title) setTitle(d.title);
        if (d.serviceType) setServiceType(d.serviceType);
        if (d.uf !== undefined) setUf(d.uf);
        if (d.concessionaria !== undefined) setConcessionaria(d.concessionaria);
        if (d.clientId !== undefined) setClientId(d.clientId);
        if (d.priority) setPriority(d.priority);
        if (d.dueDate !== undefined) setDueDate(d.dueDate);
        if (d.data && typeof d.data === "object") setData(d.data);
      }
    } catch {}
    setHydrated(true);
  }, [isEdit]);

  // Salva rascunho a cada alteração (depois de hidratar; só no modo criação).
  useEffect(() => {
    if (isEdit || !hydrated) return;
    try {
      const draft: DraftState = {
        title,
        serviceType,
        uf,
        concessionaria,
        clientId,
        priority,
        dueDate,
        data,
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {}
  }, [
    isEdit,
    hydrated,
    title,
    serviceType,
    uf,
    concessionaria,
    clientId,
    priority,
    dueDate,
    data,
  ]);

  const clearDraft = useCallback(() => {
    if (isEdit) return;
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {}
  }, [isEdit]);

  // Valores de campo do documento ficam em data[docId][name]; com fallback
  // automático para o campo equivalente do projeto (ver field-aliases.ts).
  const getDocVal = (docId: string, name: string): unknown =>
    resolveDocFieldValue(docId, name, data);
  const setDocVal = (docId: string, name: string, value: string | boolean) =>
    setData((prev) => ({
      ...prev,
      [docId]: {
        ...((prev[docId] as Record<string, unknown> | undefined) ?? {}),
        [name]: value,
      },
    }));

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

  const uploadOne = async (
    projectId: string,
    kind: string,
    file: File,
  ): Promise<void> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", kind);
    const res = await fetch(`/api/painel/projetos/${projectId}/documentos`, {
      method: "POST",
      body: fd,
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.error || "Falha no upload");
    }
  };

  const uploadDoc = async (kind: string, file: File) => {
    if (!initial?.id) return;
    setUploadingKind(kind);
    setServerError(null);
    try {
      await uploadOne(initial.id, kind, file);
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
    fetch("/api/painel/clientes?all=1")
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

  // Documentos da concessionária (passos do wizard além do passo 0).
  const docTemplates = useMemo(
    () => getProjectDocuments(serviceType, concessionaria || null),
    [serviceType, concessionaria],
  );
  const totalSteps = 1 + docTemplates.length;
  // Se o usuário trocar tipo/concessionária e o passo atual sumir, volta ao 0.
  useEffect(() => {
    if (step > docTemplates.length) setStep(0);
  }, [docTemplates.length, step]);

  const setField = (name: string, value: string | boolean) =>
    setData((prev) => ({ ...prev, [name]: value }));

  // Endereço como bloco compartilhado (cep/endereco/numero/...).
  const addressValues: AddressValues = {
    cep: (data.cep as string) ?? "",
    endereco: (data.endereco as string) ?? "",
    numero: (data.numero as string) ?? "",
    complemento: (data.complemento as string) ?? "",
    bairro: (data.bairro as string) ?? "",
    cidade: (data.cidade as string) ?? "",
    estado: (data.estado as string) ?? "",
  };
  const onAddressChange = (k: keyof AddressValues, v: string) =>
    setData((prev) => ({ ...prev, [k]: v }));

  const addPending = (kind: string, file: File) =>
    setPendingByKind((prev) => ({
      ...prev,
      [kind]: [...(prev[kind] ?? []), file],
    }));
  const removePending = (kind: string, idx: number) =>
    setPendingByKind((prev) => ({
      ...prev,
      [kind]: (prev[kind] ?? []).filter((_, i) => i !== idx),
    }));

  const flushPending = async (projectId: string): Promise<void> => {
    const tasks: Promise<void>[] = [];
    for (const [kind, files] of Object.entries(pendingByKind)) {
      for (const f of files) tasks.push(uploadOne(projectId, kind, f));
    }
    if (tasks.length === 0) return;
    const results = await Promise.allSettled(tasks);
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) {
      setServerError(
        `Projeto salvo, mas ${failed} arquivo(s) não foram enviados. Tente reenviar na edição.`,
      );
    }
  };

  const saveProject = async (): Promise<void> => {
    if (title.trim().length < 2) {
      setServerError("Informe um título.");
      setStep(0);
      return;
    }
    setSubmitting(true);
    setServerError(null);

    const payload = {
      title: title.trim(),
      serviceType,
      uf: uf || undefined,
      concessionaria: concessionaria || undefined,
      clientId: clientId || undefined,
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

      // Após criar, envia os arquivos pendentes acumulados na fila.
      if (!isEdit) {
        const newId = json.project?.id ?? json.id;
        if (newId) await flushPending(newId);
        setPendingByKind({});
      }
      clearDraft();
      onSuccess();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Erro ao salvar");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = () => {
    // Não limpa o rascunho — usuário pode voltar e continuar.
    onCancel();
  };

  const discardDraft = () => {
    clearDraft();
    onCancel();
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Em passos intermediários, Enter/submit apenas avança o wizard.
    if (step < totalSteps - 1) {
      setStep(step + 1);
      return;
    }
    await saveProject();
  };

  const pendingCount = Object.values(pendingByKind).reduce(
    (n, arr) => n + arr.length,
    0,
  );

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {/* Stepper (só quando a concessionária tem documentos) */}
      {docTemplates.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 pb-3 text-xs">
          {["Dados do projeto", ...docTemplates.map((d) => d.label)].map(
            (label, i) => (
              <span key={i} className="flex items-center gap-1.5">
                {i > 0 && <span className="text-navy-100/30">›</span>}
                <button
                  type="button"
                  onClick={() => setStep(i)}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    step === i
                      ? "bg-cyan-500/20 text-cyan-300"
                      : "text-navy-100/50 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              </span>
            ),
          )}
        </div>
      )}

      {step === 0 && (
        <>
          {/* Identificação */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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
                className={`${inputCls} cursor-not-allowed opacity-60`}
                placeholder="Gerado automaticamente ao salvar"
                value={initial?.code ?? ""}
                disabled
                readOnly
                title="Gerado automaticamente a partir do tipo de projeto — não é editável."
              />
            </div>
          </div>

          {/* Tipo de projeto → muda etapas e campos */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                    <option
                      key={c.sigla}
                      value={c.sigla}
                      className="bg-navy-950"
                    >
                      {c.nome}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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

          {/* Endereço (CEP autocomplete) */}
          <AddressFieldset
            values={addressValues}
            onChange={onAddressChange}
            accent="cyan"
            title="Endereço da obra/instalação"
          />

          {/* Campos dinâmicos por grupo */}
          {groups.map(([group, gfields]) => (
            <div key={group}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
                {group}
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                        pendingByKind,
                        onAddPending: addPending,
                        onRemovePending: removePending,
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      {/* Passo de documento da concessionária (Anexo E/F da CPFL etc.) */}
      {step > 0 && docTemplates[step - 1] && (
        <DocumentStep
          template={docTemplates[step - 1]}
          getVal={(name) => getDocVal(docTemplates[step - 1].id, name)}
          setVal={(name, value) =>
            setDocVal(docTemplates[step - 1].id, name, value)
          }
          projectId={initial?.id}
          concessionaria={concessionaria || null}
        />
      )}

      {serverError && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {serverError}
        </p>
      )}

      {!isEdit && pendingCount > 0 && step > 0 && (
        <p className="rounded-lg border border-orange-400/20 bg-orange-500/5 px-3 py-2 text-xs text-orange-200/80">
          {pendingCount} arquivo(s) pendente(s) serão enviados quando você
          salvar o projeto.
        </p>
      )}

      <div className="flex items-center justify-between gap-3 pt-2">
        <div className="flex gap-2">
          {step > 0 && (
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
              Voltar
            </button>
          )}
          {!isEdit && (
            <button
              type="button"
              onClick={discardDraft}
              className="text-xs text-navy-100/30 hover:text-red-400"
              title="Descartar rascunho"
            >
              Descartar rascunho
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCancel}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
          >
            Cancelar
          </button>
          {/* "Salvar agora" disponível em qualquer passo. */}
          <button
            type="button"
            onClick={saveProject}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 px-4 py-2 text-sm font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/10 disabled:opacity-50"
            title="Salva o projeto sem precisar preencher os documentos"
          >
            <Save className="h-4 w-4" />
            {submitting ? "Salvando..." : isEdit ? "Salvar" : "Salvar agora"}
          </button>
          {step < totalSteps - 1 && (
            <button
              type="button"
              onClick={() => setStep(step + 1)}
              className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-cyan-500 to-cyan-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
            >
              Próximo
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
