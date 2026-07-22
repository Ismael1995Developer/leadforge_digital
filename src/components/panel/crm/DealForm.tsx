"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { createDealSchema } from "@/lib/crm/validation";
import {
  DEAL_STAGES,
  DEAL_STAGE_LABELS,
  type DealStage,
  type DealDTO,
} from "@/lib/crm/types";
import { CurrencyField } from "@/components/panel/shared/CurrencyField";
import { formatCurrencyValue } from "@/lib/currency";

interface ClientOption {
  id: string;
  companyName: string;
}

interface FormValues {
  title: string;
  clientId: string;
  stage: DealStage;
  estimatedValue: string;
  budgetMonthly: string;
  source: string;
  interest: string;
  nextAction: string;
  nextActionAt: string;
  lossReason: string;
}

const EMPTY: FormValues = {
  title: "",
  clientId: "",
  stage: "NEW_LEAD",
  estimatedValue: "",
  budgetMonthly: "",
  source: "",
  interest: "",
  nextAction: "",
  nextActionAt: "",
  lossReason: "",
};

function dtoToForm(d: DealDTO): FormValues {
  return {
    title: d.title,
    clientId: d.clientId ?? "",
    stage: d.stage,
    estimatedValue:
      d.estimatedValue != null ? formatCurrencyValue(d.estimatedValue) : "",
    budgetMonthly:
      d.budgetMonthly != null ? formatCurrencyValue(d.budgetMonthly) : "",
    source: d.source ?? "",
    interest: d.interest ?? "",
    nextAction: d.nextAction ?? "",
    nextActionAt: d.nextActionAt ? d.nextActionAt.slice(0, 10) : "",
    lossReason: d.lossReason ?? "",
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function DealForm({
  initial,
  defaultStage,
  onSuccess,
  onCancel,
}: {
  initial?: DealDTO;
  defaultStage?: DealStage;
  onSuccess: (d: DealDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);

  const {
    register,
    handleSubmit,
    setError,
    watch,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial
      ? dtoToForm(initial)
      : { ...EMPTY, stage: defaultStage ?? "NEW_LEAD" },
  });

  const stage = watch("stage");

  useEffect(() => {
    fetch("/api/painel/clientes?page=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.clients) {
          setClients(
            j.clients.map((c: ClientOption) => ({
              id: c.id,
              companyName: c.companyName,
            })),
          );
          // Select nativo é uncontrolled: se o defaultValue chegou antes das
          // options existirem, o browser ignora e volta pro option vazio.
          // Reaplica o valor agora que a lista de clientes já está no DOM.
          if (initial?.clientId) {
            setValue("clientId", initial.clientId);
          }
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const parsed = createDealSchema.safeParse(values);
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
        isEdit ? `/api/painel/crm/${initial!.id}` : "/api/painel/crm",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar negócio");
      onSuccess(json.deal);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="title">
          Título / oportunidade *
        </label>
        <input
          id="title"
          className={inputCls}
          placeholder="Ex.: Salão da Ana — Presença Digital"
          {...register("title")}
        />
        {errors.title && (
          <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="clientId">
            Cliente
          </label>
          <select id="clientId" className={inputCls} {...register("clientId")}>
            <option value="" className="bg-navy-950">
              Sem cliente vinculado
            </option>
            {clients.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {c.companyName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="stage">
            Estágio
          </label>
          <select id="stage" className={inputCls} {...register("stage")}>
            {DEAL_STAGES.map((s) => (
              <option key={s} value={s} className="bg-navy-950">
                {DEAL_STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CurrencyField
          control={control}
          name="estimatedValue"
          label="Valor estimado (R$)"
          error={errors.estimatedValue?.message}
        />
        <div>
          <label className={labelCls} htmlFor="source">
            Origem
          </label>
          <input
            id="source"
            className={inputCls}
            placeholder="indicação, site, prospecção..."
            {...register("source")}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <CurrencyField
            control={control}
            name="budgetMonthly"
            label="Orçamento mensal do lead (R$)"
            error={errors.budgetMonthly?.message}
          />
          <p className="mt-1 text-[11px] text-navy-100/40">
            Auto-preenchido do onboarding quando disponível; editável.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="interest">
            Interesse (combo/serviço)
          </label>
          <input
            id="interest"
            className={inputCls}
            placeholder="Ex.: Combo Presença Digital"
            {...register("interest")}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="nextAction">
            Próxima ação
          </label>
          <input
            id="nextAction"
            className={inputCls}
            placeholder="Ex.: enviar proposta"
            {...register("nextAction")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="nextActionAt">
            Quando
          </label>
          <input
            id="nextActionAt"
            type="date"
            className={inputCls}
            {...register("nextActionAt")}
          />
        </div>
      </div>

      {stage === "LOST" && (
        <div>
          <label className={labelCls} htmlFor="lossReason">
            Motivo da perda
          </label>
          <input
            id="lossReason"
            className={inputCls}
            placeholder="Ex.: preço, sem retorno, fechou com concorrente..."
            {...register("lossReason")}
          />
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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar negócio"}
        </button>
      </div>
    </form>
  );
}
