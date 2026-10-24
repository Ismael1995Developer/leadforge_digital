"use client";

import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Plus } from "lucide-react";
import { createDealSchema } from "@backend/lib/crm/validation";
import {
  DEAL_TEMPERATURES,
  DEAL_TEMPERATURE_LABELS,
  DEAL_SOURCE_OPTIONS,
  type DealTemperature,
  type DealDTO,
} from "@backend/lib/crm/types";
import type { PipelineStageDTO } from "@backend/lib/crm/pipelines/types";
import type { CrmCatalogItemDTO } from "@backend/lib/crm/catalog/types";
import { CurrencyField } from "@frontend/components/panel/shared/CurrencyField";
import { formatCurrencyValue } from "@backend/lib/currency";
import { Modal } from "@frontend/components/panel/Modal";
import { ContactForm } from "./ContactForm";
import type { CrmContactDTO } from "@backend/lib/crm/contacts/types";

interface ClientOption {
  id: string;
  companyName: string;
}

interface TeamOption {
  id: string;
  name: string;
}

interface ContactOption {
  id: string;
  name: string;
  clientId: string | null;
}

interface FormValues {
  title: string;
  clientId: string;
  contactId: string;
  assigneeId: string;
  stageId: string;
  temperature: DealTemperature | "";
  probability: string;
  estimatedValue: string;
  budgetMonthly: string;
  source: string;
  interest: string;
  nextAction: string;
  nextActionAt: string;
  objectionId: string;
  lossReasonId: string;
  tagNames: string[];
}

const EMPTY: FormValues = {
  title: "",
  clientId: "",
  contactId: "",
  assigneeId: "",
  stageId: "",
  temperature: "",
  probability: "",
  estimatedValue: "",
  budgetMonthly: "",
  source: "",
  interest: "",
  nextAction: "",
  nextActionAt: "",
  objectionId: "",
  lossReasonId: "",
  tagNames: [],
};

function dtoToForm(d: DealDTO): FormValues {
  return {
    title: d.title,
    clientId: d.clientId ?? "",
    contactId: d.contactId ?? "",
    assigneeId: d.assigneeId ?? "",
    stageId: d.stageId ?? "",
    temperature: d.temperature ?? "",
    probability: d.probability != null ? String(d.probability) : "",
    estimatedValue:
      d.estimatedValue != null ? formatCurrencyValue(d.estimatedValue) : "",
    budgetMonthly:
      d.budgetMonthly != null ? formatCurrencyValue(d.budgetMonthly) : "",
    source: d.source ?? "",
    interest: d.interest ?? "",
    nextAction: d.nextAction ?? "",
    nextActionAt: d.nextActionAt ? d.nextActionAt.slice(0, 10) : "",
    objectionId: d.objectionId ?? "",
    lossReasonId: d.lossReasonId ?? "",
    tagNames: d.tagNames ?? [],
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function DealForm({
  initial,
  defaultPipelineId,
  defaultStageId,
  onSuccess,
  onCancel,
}: {
  initial?: DealDTO;
  defaultPipelineId?: string;
  defaultStageId?: string;
  onSuccess: (d: DealDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [team, setTeam] = useState<TeamOption[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [showNewContact, setShowNewContact] = useState(false);
  const [stages, setStages] = useState<PipelineStageDTO[]>([]);
  const [objections, setObjections] = useState<CrmCatalogItemDTO[]>([]);
  const [lossReasons, setLossReasons] = useState<CrmCatalogItemDTO[]>([]);
  const [tags, setTags] = useState<CrmCatalogItemDTO[]>([]);
  const [comboNames, setComboNames] = useState<string[]>([]);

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
      : { ...EMPTY, stageId: defaultStageId ?? "" },
  });

  const stageId = watch("stageId");
  const clientId = watch("clientId");
  const selectedTags = watch("tagNames");
  const isLostStage = stages.find((s) => s.id === stageId)?.category === "LOST";

  const loadContacts = () =>
    fetch("/api/painel/crm/contatos")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.contacts) {
          setContacts(
            j.contacts.map(
              (c: CrmContactDTO): ContactOption => ({
                id: c.id,
                name: c.name,
                clientId: c.clientId,
              }),
            ),
          );
        }
      })
      .catch(() => {});

  useEffect(() => {
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.clients) {
          setClients(
            j.clients.map((c: ClientOption) => ({
              id: c.id,
              companyName: c.companyName,
            })),
          );
        }
      })
      .catch(() => {});
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.team) setTeam(j.team);
      })
      .catch(() => {});
    loadContacts();

    const pipelineReq = initial?.pipelineId
      ? fetch(`/api/painel/crm/pipelines/${initial.pipelineId}`)
      : defaultPipelineId
        ? fetch(`/api/painel/crm/pipelines/${defaultPipelineId}`)
        : fetch("/api/painel/crm/pipelines").then(async (r) => {
            const j = r.ok ? await r.json() : null;
            const first = j?.pipelines?.[0];
            return first
              ? { ok: true, json: async () => ({ pipeline: first }) }
              : r;
          });
    Promise.resolve(pipelineReq)
      .then((r) => (r && "ok" in r && r.ok ? r.json() : null))
      .then((j) => {
        if (j?.pipeline?.stages) setStages(j.pipeline.stages);
      })
      .catch(() => {});

    fetch("/api/painel/combos?status=ACTIVE")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.combos) {
          setComboNames(j.combos.map((c: { name: string }) => c.name));
        }
      })
      .catch(() => {});
    fetch("/api/painel/crm/catalogo?kind=OBJECTION")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.items) setObjections(j.items);
      })
      .catch(() => {});
    fetch("/api/painel/crm/catalogo?kind=LOSS_REASON")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.items) setLossReasons(j.items);
      })
      .catch(() => {});
    fetch("/api/painel/crm/catalogo?kind=TAG")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.items) setTags(j.items);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Os selects cuja lista chega por fetch (cliente, estágio, contato,
  // responsável, objeção, motivo da perda) são controlados (Controller): o
  // valor do formulário é reaplicado a cada render, então o que já estava
  // salvo aparece assim que as <option> chegam. Num <select> não-controlado o
  // valor era aplicado antes de a opção existir e o campo reabria na primeira
  // opção — e reaplicar com setValue logo após o setState não resolvia, porque
  // as <option> ainda não estavam no DOM.

  // Contatos da empresa selecionada primeiro (mas não esconde os demais —
  // um negócio pode nascer de um contato sem empresa vinculada ainda).
  const sortedContacts = [...contacts].sort((a, b) => {
    const aMatch = clientId && a.clientId === clientId ? 0 : 1;
    const bMatch = clientId && b.clientId === clientId ? 0 : 1;
    return aMatch - bMatch || a.name.localeCompare(b.name);
  });

  // Valor já gravado fora da lista (texto livre antigo, combo arquivado)
  // continua selecionável: o seletor nunca apaga o que está salvo.
  const withCurrent = (options: readonly string[], current?: string | null) =>
    current && !options.includes(current) ? [current, ...options] : options;
  const sourceOptions = withCurrent(DEAL_SOURCE_OPTIONS, initial?.source);
  const interestOptions = withCurrent(comboNames, initial?.interest);

  const toggleTag = (name: string) => {
    const current = selectedTags ?? [];
    setValue(
      "tagNames",
      current.includes(name)
        ? current.filter((t) => t !== name)
        : [...current, name],
    );
  };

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
    <>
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
            <Controller
              control={control}
              name="clientId"
              render={({ field }) => (
                <select id="clientId" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Sem cliente vinculado
                  </option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id} className="bg-navy-950">
                      {c.companyName}
                    </option>
                  ))}
                </select>
              )}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="stageId">
              Estágio
            </label>
            <Controller
              control={control}
              name="stageId"
              render={({ field }) => (
                <select id="stageId" className={inputCls} {...field}>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id} className="bg-navy-950">
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="contactId">
              Contato principal
            </label>
            <div className="flex gap-2">
              <Controller
                control={control}
                name="contactId"
                render={({ field }) => (
                  <select id="contactId" className={inputCls} {...field}>
                    <option value="" className="bg-navy-950">
                      Sem contato vinculado
                    </option>
                    {sortedContacts.map((c) => (
                      <option key={c.id} value={c.id} className="bg-navy-950">
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              />
              <button
                type="button"
                onClick={() => setShowNewContact(true)}
                title="Novo contato"
                className="shrink-0 rounded-lg border border-white/10 px-3 text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="assigneeId">
              Responsável
            </label>
            <Controller
              control={control}
              name="assigneeId"
              render={({ field }) => (
                <select id="assigneeId" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Sem responsável definido
                  </option>
                  {team.map((u) => (
                    <option key={u.id} value={u.id} className="bg-navy-950">
                      {u.name}
                    </option>
                  ))}
                </select>
              )}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="temperature">
              Temperatura
            </label>
            <select
              id="temperature"
              className={inputCls}
              {...register("temperature")}
            >
              <option value="" className="bg-navy-950">
                Não definida
              </option>
              {DEAL_TEMPERATURES.map((t) => (
                <option key={t} value={t} className="bg-navy-950">
                  {DEAL_TEMPERATURE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="probability">
              Probabilidade de fechamento (%)
            </label>
            <input
              id="probability"
              type="number"
              min={0}
              max={100}
              className={inputCls}
              placeholder="Ex.: 60"
              {...register("probability")}
            />
            {errors.probability && (
              <p className="mt-1 text-xs text-red-400">
                {errors.probability.message}
              </p>
            )}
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
            <Controller
              control={control}
              name="source"
              render={({ field }) => (
                <select id="source" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Sem origem definida
                  </option>
                  {sourceOptions.map((s) => (
                    <option key={s} value={s} className="bg-navy-950">
                      {s}
                    </option>
                  ))}
                </select>
              )}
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
            <Controller
              control={control}
              name="interest"
              render={({ field }) => (
                <select id="interest" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Sem interesse definido
                  </option>
                  {interestOptions.map((n) => (
                    <option key={n} value={n} className="bg-navy-950">
                      {n}
                    </option>
                  ))}
                </select>
              )}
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

        <div>
          <label className={labelCls} htmlFor="objectionId">
            Objeção principal
          </label>
          <Controller
            control={control}
            name="objectionId"
            render={({ field }) => (
              <select id="objectionId" className={inputCls} {...field}>
                <option value="" className="bg-navy-950">
                  Sem objeção registrada
                </option>
                {objections.map((o) => (
                  <option key={o.id} value={o.id} className="bg-navy-950">
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          />
        </div>

        {tags.length > 0 && (
          <div>
            <label className={labelCls}>Tags</label>
            <div className="flex flex-wrap gap-2">
              {tags.map((t) => {
                const active = (selectedTags ?? []).includes(t.name);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTag(t.name)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? "border-orange-400/60 bg-orange-500/15 text-orange-300"
                        : "border-white/10 text-navy-100/60 hover:bg-white/5"
                    }`}
                    style={
                      active && t.color
                        ? { borderColor: t.color, color: t.color }
                        : undefined
                    }
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {isLostStage && (
          <div>
            <label className={labelCls} htmlFor="lossReasonId">
              Motivo da perda
            </label>
            <Controller
              control={control}
              name="lossReasonId"
              render={({ field }) => (
                <select id="lossReasonId" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Selecione um motivo
                  </option>
                  {lossReasons.map((r) => (
                    <option key={r.id} value={r.id} className="bg-navy-950">
                      {r.name}
                    </option>
                  ))}
                </select>
              )}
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
      {showNewContact && (
        <Modal title="Novo contato" onClose={() => setShowNewContact(false)}>
          <ContactForm
            defaultClientId={clientId || undefined}
            onCancel={() => setShowNewContact(false)}
            onSuccess={(c) => {
              setShowNewContact(false);
              loadContacts().then(() => setValue("contactId", c.id));
            }}
          />
        </Modal>
      )}
    </>
  );
}
