"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { createTemplateSchema } from "@/lib/templates/validation";
import {
  TEMPLATE_CATEGORIES,
  TEMPLATE_CHANNELS,
  type TemplateDTO,
} from "@/lib/templates/types";

interface FormValues {
  category: string;
  title: string;
  channel: string;
  body: string;
}

const EMPTY: FormValues = {
  category: "Follow-up",
  title: "",
  channel: "WhatsApp",
  body: "",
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

export function TemplateForm({
  initial,
  onSuccess,
  onCancel,
}: {
  initial?: TemplateDTO;
  onSuccess: (t: TemplateDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);

  // Categoria do registro pode não estar na lista sugerida (texto livre).
  const categoryOptions =
    initial?.category && !TEMPLATE_CATEGORIES.includes(initial.category)
      ? [initial.category, ...TEMPLATE_CATEGORIES]
      : TEMPLATE_CATEGORIES;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });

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

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="category">
            Categoria *
          </label>
          <select id="category" className={inputCls} {...register("category")}>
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
        <label className={labelCls} htmlFor="body">
          Mensagem *
        </label>
        <textarea
          id="body"
          rows={6}
          className={`${inputCls} resize-none`}
          placeholder="Use {{cliente}}, {{valor}} como variáveis..."
          {...register("body")}
        />
        {errors.body && (
          <p className="mt-1 text-xs text-red-400">{errors.body.message}</p>
        )}
        <p className="mt-1 text-[11px] text-navy-100/30">
          Dica: use {"{{cliente}}"}, {"{{valor}}"} e troque na hora de enviar.
        </p>
      </div>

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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar template"}
        </button>
      </div>
    </form>
  );
}
