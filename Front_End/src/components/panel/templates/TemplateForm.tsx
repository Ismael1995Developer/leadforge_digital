"use client";

import { useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Code2, Eye, Trash2 } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { AdvancedJsonEditor } from "@frontend/components/panel/shared/AdvancedJsonEditor";
import { TemplateVariablePicker } from "@frontend/components/panel/shared/TemplateVariablePicker";
import {
  createTemplateSchema,
  templateFormSchema,
  type TemplateFormInput,
} from "@backend/lib/templates/validation";
import {
  TEMPLATE_CATEGORIES,
  TEMPLATE_CHANNELS,
  type TemplateDTO,
} from "@backend/lib/templates/types";
import { MESSAGE_TEMPLATE_VARIABLE_CATEGORIES } from "@backend/lib/templates/registry";
import {
  LEGACY_PREVIEW_FIXTURE,
  resolveMessageTemplatePreview,
} from "@backend/lib/templates/legacyCompat";
import { PREVIEW_FIXTURE_CONTEXT } from "@backend/lib/templates/preview-fixture";

type FormValues = TemplateFormInput;

const EMPTY: FormValues = {
  category: "Follow-up",
  title: "",
  channel: "WhatsApp",
  body: "",
};

/** Popula o botão "Usar exemplo" do editor JSON — já demonstra a sintaxe
 *  moderna de variável (`{{categoria.campo}}`), não a legada. */
const JSON_EXAMPLE: FormValues = {
  category: "Follow-up",
  title: "Follow-up D+3 sem resposta",
  channel: "WhatsApp",
  body: "Olá {{client.contactName}}, tudo bem? Sobre {{deal.title}}, ainda faz sentido continuarmos a conversa?",
};

function dtoToForm(t: TemplateDTO): FormValues {
  return {
    category: t.category,
    title: t.title,
    channel: t.channel ?? "",
    body: t.body,
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";
const toolbarButtonCls =
  "inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white";

export function TemplateForm({
  initial,
  onSuccess,
  onCancel,
  onDelete,
  openJsonOnMount = false,
}: {
  initial?: TemplateDTO;
  onSuccess: (t: TemplateDTO) => void;
  onCancel: () => void;
  /** Só quando editando (§9: ação destrutiva secundária, no rodapé). */
  onDelete?: () => void;
  /** Ação "JSON" do card na listagem (Comercial → Templates): abre este
   *  MESMO formulário já com a edição avançada em foco, em vez do visual
   *  primeiro — nenhum editor paralelo, só o ponto de entrada muda. */
  openJsonOnMount?: boolean;
}) {
  const isEdit = Boolean(initial);
  const formId = useId();
  const [serverError, setServerError] = useState<string | null>(null);
  const [showJsonEditor, setShowJsonEditor] = useState(openJsonOnMount);
  const [showPreview, setShowPreview] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  // Categoria do registro pode não estar na lista sugerida (texto livre).
  const categoryOptions =
    initial?.category && !TEMPLATE_CATEGORIES.includes(initial.category)
      ? [initial.category, ...TEMPLATE_CATEGORIES]
      : TEMPLATE_CATEGORIES;

  const {
    register,
    handleSubmit,
    setError,
    getValues,
    setValue,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });

  const { ref: bodyRegisterRef, ...bodyRegisterRest } = register("body");
  const bodyValue = watch("body");

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const parsed = createTemplateSchema.safeParse(values);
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
          ? `/api/painel/templates/${initial!.id}`
          : "/api/painel/templates",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar template");
      onSuccess(json.template);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  const preview = showPreview
    ? resolveMessageTemplatePreview(
        bodyValue,
        LEGACY_PREVIEW_FIXTURE,
        PREVIEW_FIXTURE_CONTEXT,
      )
    : null;

  const footer = (
    <div className="flex items-center justify-between gap-2">
      {isEdit && onDelete && (
        <button
          type="button"
          onClick={onDelete}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Excluir
        </button>
      )}
      <div className="ml-auto flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          form={formId}
          disabled={isSubmitting}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar template"}
        </button>
      </div>
    </div>
  );

  return (
    <Modal
      title={isEdit ? "Editar template" : "Novo template"}
      onClose={onCancel}
      footer={footer}
    >
      <form id={formId} onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="category">
              Categoria *
            </label>
            <select
              id="category"
              className={inputCls}
              {...register("category")}
            >
              {categoryOptions.map((c) => (
                <option key={c} value={c} className="bg-navy-950">
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="channel">
              Canal
            </label>
            <select id="channel" className={inputCls} {...register("channel")}>
              <option value="" className="bg-navy-950">
                Qualquer
              </option>
              {TEMPLATE_CHANNELS.map((c) => (
                <option key={c} value={c} className="bg-navy-950">
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={labelCls} htmlFor="title">
            Título *
          </label>
          <input
            id="title"
            className={inputCls}
            placeholder="Ex.: Follow-up D+3 sem resposta"
            {...register("title")}
          />
          {errors.title && (
            <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>
          )}
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className={labelCls} htmlFor="body">
              Mensagem *
            </label>
          </div>

          {/* Toolbar acessível (§9): inserir variável, preview e JSON
              avançado ficam juntos, antes do textarea — nunca escondidos no
              fim do scroll. */}
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <TemplateVariablePicker
              categories={MESSAGE_TEMPLATE_VARIABLE_CATEGORIES}
              inputRef={bodyRef}
              value={bodyValue}
              onChange={(next) => setValue("body", next, { shouldDirty: true })}
            />
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className={toolbarButtonCls}
            >
              <Eye className="h-3.5 w-3.5" />
              Visualizar resultado
            </button>
            <button
              type="button"
              onClick={() => setShowJsonEditor(true)}
              className={toolbarButtonCls}
            >
              <Code2 className="h-3.5 w-3.5" />
              Edição avançada (JSON)
            </button>
          </div>

          <textarea
            id="body"
            rows={6}
            className={`${inputCls} resize-none`}
            placeholder="Escreva a mensagem..."
            ref={(el) => {
              bodyRegisterRef(el);
              bodyRef.current = el;
            }}
            {...bodyRegisterRest}
          />
          {errors.body && (
            <p className="mt-1 text-xs text-red-400">{errors.body.message}</p>
          )}

          {preview && (
            <div className="mt-2 rounded-xl border border-white/10 bg-navy-950/60 p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-navy-100/40">
                  Pré-visualização com dados de exemplo — nunca dados reais
                </p>
                <button
                  type="button"
                  onClick={() => setShowPreview(false)}
                  aria-label="Fechar pré-visualização"
                  className="rounded p-0.5 text-navy-100/40 hover:text-white"
                >
                  ×
                </button>
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-xs text-navy-100/80">
                {preview.text}
              </pre>
              {preview.unresolved.length > 0 && (
                <p className="mt-2 text-xs text-amber-400">
                  Variável não reconhecida: {preview.unresolved.join(", ")}
                </p>
              )}
            </div>
          )}
        </div>

        {serverError && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {serverError}
          </p>
        )}
      </form>

      {showJsonEditor && (
        <AdvancedJsonEditor<FormValues>
          title={
            isEdit
              ? "Template — Edição avançada (JSON)"
              : "Novo template — JSON"
          }
          value={getValues()}
          schema={templateFormSchema}
          example={JSON_EXAMPLE}
          variableCategories={MESSAGE_TEMPLATE_VARIABLE_CATEGORIES}
          onApply={(data) => {
            reset(data);
            setShowJsonEditor(false);
          }}
          onClose={() => setShowJsonEditor(false)}
        />
      )}
    </Modal>
  );
}
