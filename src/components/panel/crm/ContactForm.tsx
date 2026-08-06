"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { AlertTriangle } from "lucide-react";
import {
  createCrmContactSchema,
  type CrmContactCreateInput,
} from "@/lib/crm/contacts/validation";
import type {
  CrmContactDTO,
  CrmContactDuplicate,
} from "@/lib/crm/contacts/types";

interface ClientOption {
  id: string;
  companyName: string;
}

interface FormValues {
  name: string;
  clientId: string;
  email: string;
  phone: string;
  phoneSecondary: string;
  whatsapp: string;
  role: string;
  city: string;
  state: string;
  source: string;
  notes: string;
  consentGiven: boolean;
  consentAt: string;
}

const EMPTY: FormValues = {
  name: "",
  clientId: "",
  email: "",
  phone: "",
  phoneSecondary: "",
  whatsapp: "",
  role: "",
  city: "",
  state: "",
  source: "",
  notes: "",
  consentGiven: false,
  consentAt: "",
};

function dtoToForm(c: CrmContactDTO): FormValues {
  return {
    name: c.name,
    clientId: c.clientId ?? "",
    email: c.email ?? "",
    phone: c.phone ?? "",
    phoneSecondary: c.phoneSecondary ?? "",
    whatsapp: c.whatsapp ?? "",
    role: c.role ?? "",
    city: c.city ?? "",
    state: c.state ?? "",
    source: c.source ?? "",
    notes: c.notes ?? "",
    consentGiven: c.consentGiven,
    consentAt: c.consentAt ? c.consentAt.slice(0, 10) : "",
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function ContactForm({
  initial,
  defaultClientId,
  onSuccess,
  onCancel,
}: {
  initial?: CrmContactDTO;
  defaultClientId?: string;
  onSuccess: (c: CrmContactDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<CrmContactDuplicate[] | null>(
    null,
  );
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [pendingValues, setPendingValues] =
    useState<CrmContactCreateInput | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial
      ? dtoToForm(initial)
      : { ...EMPTY, clientId: defaultClientId ?? "" },
  });

  const consentGiven = watch("consentGiven");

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
          const initialClientId = initial?.clientId ?? defaultClientId;
          if (initialClientId) setValue("clientId", initialClientId);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(values: CrmContactCreateInput, force: boolean) {
    setServerError(null);
    const res = await fetch(
      isEdit
        ? `/api/painel/crm/contatos/${initial!.id}`
        : "/api/painel/crm/contatos",
      {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, force }),
      },
    );
    const json = await res.json().catch(() => ({}));
    if (res.status === 409 && json.duplicates) {
      setDuplicates(json.duplicates);
      setPendingValues(values);
      return;
    }
    if (!res.ok) {
      setServerError(json.error || "Erro ao salvar contato");
      return;
    }
    setDuplicates(null);
    onSuccess(json.contact);
  }

  const onSubmit = async (values: FormValues) => {
    const parsed = createCrmContactSchema.safeParse(values);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && key in EMPTY) {
          setError(key as keyof FormValues, { message: issue.message });
        }
      }
      return;
    }
    await submit(parsed.data, false);
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="contact-name">
          Nome completo *
        </label>
        <input
          id="contact-name"
          className={inputCls}
          placeholder="Ex.: Ana Souza"
          {...register("name")}
        />
        {errors.name && (
          <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>
        )}
      </div>

      <div>
        <label className={labelCls} htmlFor="contact-clientId">
          Empresa
        </label>
        <select
          id="contact-clientId"
          className={inputCls}
          {...register("clientId")}
        >
          <option value="" className="bg-navy-950">
            Sem empresa vinculada
          </option>
          {clients.map((c) => (
            <option key={c.id} value={c.id} className="bg-navy-950">
              {c.companyName}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="contact-whatsapp">
            WhatsApp
          </label>
          <input
            id="contact-whatsapp"
            className={inputCls}
            placeholder="(11) 98888-7777"
            {...register("whatsapp")}
          />
          {errors.whatsapp && (
            <p className="mt-1 text-xs text-red-400">
              {errors.whatsapp.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="contact-phone">
            Telefone principal
          </label>
          <input
            id="contact-phone"
            className={inputCls}
            placeholder="(11) 3333-4444"
            {...register("phone")}
          />
          {errors.phone && (
            <p className="mt-1 text-xs text-red-400">{errors.phone.message}</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="contact-email">
            E-mail
          </label>
          <input
            id="contact-email"
            type="email"
            className={inputCls}
            placeholder="contato@empresa.com"
            {...register("email")}
          />
          {errors.email && (
            <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="contact-role">
            Cargo/função
          </label>
          <input
            id="contact-role"
            className={inputCls}
            placeholder="Ex.: Sócia, Gerente..."
            {...register("role")}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-start">
        <div>
          <label className={labelCls} htmlFor="contact-city">
            Cidade
          </label>
          <input id="contact-city" className={inputCls} {...register("city")} />
        </div>
        <div className="w-full sm:w-24">
          <label className={labelCls} htmlFor="contact-state">
            UF
          </label>
          <input
            id="contact-state"
            className={inputCls}
            maxLength={2}
            placeholder="SP"
            {...register("state")}
          />
        </div>
      </div>

      <div>
        <label className={labelCls} htmlFor="contact-source">
          Origem do contato
        </label>
        <input
          id="contact-source"
          className={inputCls}
          placeholder="indicação, site, prospecção..."
          {...register("source")}
        />
      </div>

      <div>
        <label className={labelCls} htmlFor="contact-notes">
          Observações
        </label>
        <textarea
          id="contact-notes"
          rows={3}
          className={inputCls}
          {...register("notes")}
        />
      </div>

      <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
        <label className="flex items-center gap-2 text-sm text-navy-100/80">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
            {...register("consentGiven")}
          />
          Contato consentiu em ser contatado (LGPD)
        </label>
        {consentGiven && (
          <div className="mt-2">
            <label className={labelCls} htmlFor="contact-consentAt">
              Data do consentimento
            </label>
            <input
              id="contact-consentAt"
              type="date"
              className={inputCls}
              {...register("consentAt")}
            />
          </div>
        )}
      </div>

      {duplicates && duplicates.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4" />
            Já existe contato com esse e-mail, telefone ou WhatsApp:
          </p>
          <ul className="mt-2 space-y-1 text-xs text-amber-100/80">
            {duplicates.map((d) => (
              <li key={d.id}>
                {d.name}
                {d.clientName ? ` — ${d.clientName}` : ""}
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => pendingValues && submit(pendingValues, true)}
            className="mt-3 rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/10"
          >
            Criar mesmo assim
          </button>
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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar contato"}
        </button>
      </div>
    </form>
  );
}
