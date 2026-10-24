"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { createAutomationSchema } from "@backend/lib/automacoes/validation";
import {
  AUTOMATION_CATEGORY_OPTIONS,
  AUTOMATION_MODE_OPTIONS,
  SOCIAL_POSTING_AUTOMATION_TYPE,
  SOCIAL_POSTING_CATEGORY_DESCRIPTION,
} from "@backend/lib/automacoes/types";
import type { AutomationDTO } from "@backend/lib/automacoes/types";

interface FormValues {
  name: string;
  description: string;
  type: string;
  webhookUrl: string;
  n8nWorkflowId: string;
  mode: string;
  active: boolean;
}

const EMPTY: FormValues = {
  name: "",
  description: "",
  type: "",
  webhookUrl: "",
  n8nWorkflowId: "",
  mode: "AGENDADO",
  active: true,
};

function dtoToForm(a: AutomationDTO): FormValues {
  return {
    name: a.name,
    description: a.description ?? "",
    type: a.type ?? "",
    webhookUrl: a.webhookUrl ?? "",
    n8nWorkflowId: a.n8nWorkflowId ?? "",
    mode: a.mode ?? "AGENDADO",
    active: a.active,
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 disabled:cursor-not-allowed disabled:opacity-50";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function AutomationForm({
  initial,
  workflows,
  isAdmin,
  onSuccess,
  onCancel,
}: {
  initial?: AutomationDTO;
  workflows: { id: string; name: string }[];
  isAdmin: boolean;
  onSuccess: (a: AutomationDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });

  const type = watch("type");
  const mode = watch("mode");
  const webhookRequired = mode !== "AGENDADO";

  // Mostra o valor atual mesmo que não esteja entre as opções canônicas
  // (categoria legada de outro módulo) — mesmo padrão já usado pra
  // n8nWorkflowId logo abaixo.
  const categoryOptions =
    type && !AUTOMATION_CATEGORY_OPTIONS.some((o) => o.value === type)
      ? [
          { value: type, label: `${type} (categoria legada)` },
          ...AUTOMATION_CATEGORY_OPTIONS,
        ]
      : AUTOMATION_CATEGORY_OPTIONS;

  // Mostra o id atual mesmo que o N8N não tenha listado (ou esteja off).
  const wfOptions =
    initial?.n8nWorkflowId &&
    !workflows.some((w) => w.id === initial.n8nWorkflowId)
      ? [
          {
            id: initial.n8nWorkflowId,
            name: `${initial.n8nWorkflowId} (atual)`,
          },
          ...workflows,
        ]
      : workflows;

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const parsed = createAutomationSchema.safeParse(values);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && key in EMPTY) {
          setError(key as keyof FormValues, { message: issue.message });
        }
      }
      return;
    }
    try {
      const res = await fetch(
        isEdit
          ? `/api/painel/automacoes/${initial!.id}`
          : "/api/painel/automacoes",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar automação");
      onSuccess(json.automation);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  const testConnection = async () => {
    if (!isEdit || testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(`/api/painel/automacoes/${initial!.id}/test`, {
        method: "POST",
      });
      const json = await res.json().catch(() => ({}));
      setTestResult({
        ok: Boolean(json.ok),
        message: json.message || (json.ok ? "Conexão OK." : "Falha no teste."),
      });
    } catch {
      setTestResult({
        ok: false,
        message: "Não foi possível testar a conexão.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="name">
          Nome *
        </label>
        <input
          id="name"
          className={inputCls}
          placeholder="Ex.: Lead novo → cria card no CRM"
          {...register("name")}
        />
        {errors.name && (
          <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>
        )}
      </div>

      <div>
        <label className={labelCls} htmlFor="description">
          Descrição
        </label>
        <textarea
          id="description"
          rows={2}
          className={`${inputCls} resize-none`}
          placeholder="O que essa automação faz..."
          {...register("description")}
        />
      </div>

      <div>
        <label className={labelCls} htmlFor="type">
          Categoria
        </label>
        <select id="type" className={inputCls} {...register("type")}>
          <option value="" className="bg-navy-950">
            — selecione —
          </option>
          {categoryOptions.map((opt) => (
            <option key={opt.value} value={opt.value} className="bg-navy-950">
              {opt.label}
            </option>
          ))}
        </select>
        {type === SOCIAL_POSTING_AUTOMATION_TYPE ? (
          <p className="mt-1 text-xs text-navy-100/40">
            {SOCIAL_POSTING_CATEGORY_DESCRIPTION}
          </p>
        ) : type === "lead" ? (
          <p className="mt-1 text-xs text-navy-100/40">
            Categoria <span className="text-navy-100/60">lead</span> dispara
            sozinha (sem precisar clicar em &quot;Executar agora&quot;) sempre
            que um lead novo chegar pelo site ou pelo Diagnóstico digital.
          </p>
        ) : null}
        {errors.type && (
          <p className="mt-1 text-xs text-red-400">{errors.type.message}</p>
        )}
      </div>

      <div>
        <label className={labelCls} htmlFor="mode">
          Modo de execução
        </label>
        <select id="mode" className={inputCls} {...register("mode")}>
          {AUTOMATION_MODE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value} className="bg-navy-950">
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className={labelCls} htmlFor="webhookUrl">
          Webhook do N8N (para disparar)
        </label>
        <input
          id="webhookUrl"
          className={inputCls}
          placeholder="https://n8n.ismaelcode.dev.br/webhook/..."
          disabled={!isAdmin}
          {...register("webhookUrl")}
        />
        {!isAdmin && (
          <p className="mt-1 text-xs text-navy-100/40">
            Só administradores podem ver e alterar o webhook.
          </p>
        )}
        {webhookRequired && (
          <p className="mt-1 text-xs text-navy-100/40">
            Obrigatório quando o modo é Webhook ou Híbrido.
          </p>
        )}
        {errors.webhookUrl && (
          <p className="mt-1 text-xs text-red-400">
            {errors.webhookUrl.message}
          </p>
        )}
      </div>

      <div>
        <label className={labelCls} htmlFor="n8nWorkflowId">
          Workflow do N8N (para status e atalho)
        </label>
        {wfOptions.length > 0 ? (
          <select
            id="n8nWorkflowId"
            className={inputCls}
            {...register("n8nWorkflowId")}
          >
            <option value="" className="bg-navy-950">
              — não vinculado —
            </option>
            {wfOptions.map((w) => (
              <option key={w.id} value={w.id} className="bg-navy-950">
                {w.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            id="n8nWorkflowId"
            className={inputCls}
            placeholder="ID do workflow (opcional)"
            {...register("n8nWorkflowId")}
          />
        )}
      </div>

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          className="h-4 w-4 accent-orange-500"
          {...register("active")}
        />
        Ativa
      </label>

      {isEdit && (
        <div className="rounded-lg border border-white/10 bg-white/5 p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-navy-100/70">
                Testar conexão
              </p>
              <p className="text-xs text-navy-100/40">
                Envia um evento de teste ao webhook, sem publicar/executar nada.
              </p>
            </div>
            <button
              type="button"
              onClick={testConnection}
              disabled={testing}
              className="shrink-0 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              {testing ? "Testando..." : "Testar conexão"}
            </button>
          </div>
          {testResult && (
            <p
              className={`mt-2 text-xs ${testResult.ok ? "text-emerald-300" : "text-red-400"}`}
            >
              {testResult.message}
            </p>
          )}
        </div>
      )}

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
          disabled={isSubmitting}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar automação"}
        </button>
      </div>
    </form>
  );
}
