"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { createClientSchema } from "@backend/lib/clientes/validation";
import { maskPhone, maskCpfCnpj } from "@backend/lib/shared/masks";
import { formatCep } from "@backend/lib/cep";
import {
  AddressFieldset,
  type AddressValues,
} from "@frontend/components/panel/forms/AddressFieldset";
import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABELS,
  CLIENT_PERSON_TYPES,
  CLIENT_PERSON_TYPE_LABELS,
  type ClientStatus,
  type ClientPersonType,
  type ClientDTO,
} from "@backend/lib/clientes/types";
import { updateClientSchema } from "@backend/lib/clientes/validation";

/**
 * Valores do formulário — todos string (inputs controlados). A validação/
 * normalização ("" → undefined) acontece via `createClientSchema.safeParse`
 * no submit, evitando o conflito de tipos input/output do z.preprocess com RHF.
 */
export interface FormValues {
  companyName: string;
  contactName: string;
  whatsapp: string;
  email: string;
  website: string;
  instagram: string;
  facebook: string;
  linkedin: string;
  googleBusinessProfile: string;
  segment: string;
  status: ClientStatus;
  personType: ClientPersonType | "";
  cpfCnpj: string;
  zipCode: string;
  streetName: string;
  streetNumber: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  startDate: string;
  notes: string;
  strategic: boolean;
}

const EMPTY: FormValues = {
  companyName: "",
  contactName: "",
  whatsapp: "",
  email: "",
  website: "",
  instagram: "",
  facebook: "",
  linkedin: "",
  googleBusinessProfile: "",
  segment: "",
  status: "LEAD",
  personType: "",
  cpfCnpj: "",
  zipCode: "",
  streetName: "",
  streetNumber: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
  startDate: "",
  notes: "",
  strategic: false,
};

function dtoToForm(c: ClientDTO): FormValues {
  return {
    companyName: c.companyName,
    contactName: c.contactName ?? "",
    whatsapp: c.whatsapp ? maskPhone(c.whatsapp) : "",
    email: c.email ?? "",
    website: c.website ?? "",
    instagram: c.instagram ?? "",
    facebook: c.facebook ?? "",
    linkedin: c.linkedin ?? "",
    googleBusinessProfile: c.googleBusinessProfile ?? "",
    segment: c.segment ?? "",
    status: c.status,
    personType: c.personType ?? "",
    cpfCnpj: c.cpfCnpj ? maskCpfCnpj(c.cpfCnpj, c.personType ?? undefined) : "",
    zipCode: c.zipCode ? formatCep(c.zipCode) : "",
    streetName: c.streetName ?? "",
    streetNumber: c.streetNumber ?? "",
    complement: c.complement ?? "",
    neighborhood: c.neighborhood ?? "",
    city: c.city ?? "",
    state: c.state ?? "",
    startDate: c.startDate ? c.startDate.slice(0, 10) : "",
    notes: c.notes ?? "",
    strategic: c.strategic ?? false,
  };
}

interface ClienteFormProps {
  /** Quando presente, o form opera em modo edição (PATCH). */
  initial?: ClientDTO;
  /** Segmentos sugeridos do espaço ativo (beleza/advocacia... ou residencial/comercial...). */
  segments: string[];
  /** Valores iniciais ao criar (ignorado em modo edição) — ex.: vindo de uma conversa do WhatsApp. */
  prefill?: Partial<FormValues>;
  onSuccess: (client: ClientDTO) => void;
  onCancel: () => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function ClienteForm({
  initial,
  segments,
  prefill,
  onSuccess,
  onCancel,
}: ClienteFormProps) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);

  // Inclui o segmento atual (de outro espaço/legado) caso não esteja na lista.
  const segmentOptions =
    initial?.segment && !segments.includes(initial.segment)
      ? [initial.segment, ...segments]
      : segments;

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    getValues,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : { ...EMPTY, ...prefill },
  });

  const whatsappReg = register("whatsapp");
  const cpfCnpjReg = register("cpfCnpj");
  const personType = watch("personType");
  const isPJ = personType === "PJ";
  const pt = personType || undefined;

  // Troca o tipo de pessoa e re-mascara o documento já digitado pro formato
  // novo (PF → CPF, PJ → CNPJ) — sem isso a máscara "não mudava" ao trocar.
  const selectPersonType = (value: ClientPersonType) => {
    setValue("personType", value);
    setValue("cpfCnpj", maskCpfCnpj(getValues("cpfCnpj"), value));
  };

  // Ponte entre o AddressFieldset compartilhado (chaves em PT-BR: cep/
  // endereco/numero/...) e os campos do form (em inglês, iguais ao
  // payerAddress do gateway de pagamento — ver lib/pagamentos).
  const addressValues: AddressValues = {
    cep: watch("zipCode"),
    endereco: watch("streetName"),
    numero: watch("streetNumber"),
    complemento: watch("complement"),
    bairro: watch("neighborhood"),
    cidade: watch("city"),
    estado: watch("state"),
  };
  const ADDRESS_FIELD_MAP: Record<keyof AddressValues, keyof FormValues> = {
    cep: "zipCode",
    endereco: "streetName",
    numero: "streetNumber",
    complemento: "complement",
    bairro: "neighborhood",
    cidade: "city",
    estado: "state",
  };
  const handleAddressChange = (key: keyof AddressValues, value: string) => {
    setValue(ADDRESS_FIELD_MAP[key], value, { shouldValidate: true });
  };
  const addressErrors: Partial<Record<keyof AddressValues, string>> = {
    cep: errors.zipCode?.message,
    endereco: errors.streetName?.message,
    numero: errors.streetNumber?.message,
    bairro: errors.neighborhood?.message,
    cidade: errors.city?.message,
    estado: errors.state?.message,
  };

  const onSubmit = async (values: FormValues) => {
    setServerError(null);

    // Só `companyName` é obrigatório pra criar o cadastro (auditoria
    // 2026-09-23 — ver o cabeçalho de `clientes/validation.ts`). Tipo de
    // pessoa, CPF/CNPJ, WhatsApp e endereço são opcionais aqui; quando
    // informados, o schema valida o FORMATO de cada um. A obrigatoriedade
    // de verdade é cobrada depois, em `qualification.ts` (gera proposta) e
    // `assertClientDataReadyForContract` (gera contrato) — nunca aqui.
    const schema = isEdit ? updateClientSchema : createClientSchema;
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string") {
          setError(key as keyof FormValues, { message: issue.message });
        }
      }
      return;
    }

    try {
      const res = await fetch(
        isEdit ? `/api/painel/clientes/${initial!.id}` : "/api/painel/clientes",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar cliente");
      onSuccess(json.client);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls}>
          Tipo de pessoa{" "}
          <span className="text-navy-100/40">
            — opcional agora, exigido para gerar proposta
          </span>
        </label>
        <div className="inline-flex rounded-lg border border-white/10 bg-navy-950/40 p-1">
          {CLIENT_PERSON_TYPES.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => selectPersonType(opt)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                personType === opt
                  ? "bg-blue-500 text-white"
                  : "text-navy-100/60 hover:text-white"
              }`}
            >
              {CLIENT_PERSON_TYPE_LABELS[opt]}
            </button>
          ))}
        </div>
        {errors.personType && (
          <p className="mt-1 text-xs text-red-400">
            {errors.personType.message}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="companyName">
            {isPJ ? "Nome da empresa *" : "Nome completo *"}
          </label>
          <input
            id="companyName"
            className={inputCls}
            placeholder={isPJ ? "Ex.: Salão da Ana Ltda" : "Ex.: Ana Souza"}
            {...register("companyName")}
          />
          {errors.companyName && (
            <p className="mt-1 text-xs text-red-400">
              {errors.companyName.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="cpfCnpj">
            {isPJ ? "CNPJ" : personType === "PF" ? "CPF" : "CPF/CNPJ"}
          </label>
          <input
            id="cpfCnpj"
            className={inputCls}
            placeholder={isPJ ? "00.000.000/0000-00" : "000.000.000-00"}
            inputMode="numeric"
            {...cpfCnpjReg}
            onChange={(e) => {
              const masked = maskCpfCnpj(e.target.value, pt);
              setValue("cpfCnpj", masked);
              e.target.value = masked;
              cpfCnpjReg.onChange(e);
            }}
          />
          {errors.cpfCnpj && (
            <p className="mt-1 text-xs text-red-400">
              {errors.cpfCnpj.message}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="contactName">
            {isPJ ? "Nome do responsável" : "Contato"}
          </label>
          <input
            id="contactName"
            className={inputCls}
            placeholder="Nome da pessoa"
            {...register("contactName")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="whatsapp">
            WhatsApp
          </label>
          <input
            id="whatsapp"
            className={inputCls}
            placeholder="(54) 99999-9999"
            inputMode="numeric"
            {...whatsappReg}
            onChange={(e) => {
              const masked = maskPhone(e.target.value);
              setValue("whatsapp", masked);
              e.target.value = masked;
              whatsappReg.onChange(e);
            }}
          />
          {errors.whatsapp && (
            <p className="mt-1 text-xs text-red-400">
              {errors.whatsapp.message}
            </p>
          )}
        </div>
      </div>

      <AddressFieldset
        values={addressValues}
        onChange={handleAddressChange}
        errors={addressErrors}
        accent="orange"
        title="Endereço (opcional)"
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="email">
            E-mail
          </label>
          <input
            id="email"
            type="email"
            className={inputCls}
            placeholder="contato@negocio.com"
            {...register("email")}
          />
          {errors.email && (
            <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="segment">
            Segmento
          </label>
          <select id="segment" className={inputCls} {...register("segment")}>
            <option value="" className="bg-navy-950">
              Selecione...
            </option>
            {segmentOptions.map((s) => (
              <option key={s} value={s} className="bg-navy-950">
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="website">
            Site
          </label>
          <input
            id="website"
            className={inputCls}
            placeholder="https://..."
            {...register("website")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="instagram">
            Instagram
          </label>
          <input
            id="instagram"
            className={inputCls}
            placeholder="@perfil"
            {...register("instagram")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="facebook">
            Facebook
          </label>
          <input
            id="facebook"
            className={inputCls}
            placeholder="@pagina ou URL"
            {...register("facebook")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="linkedin">
            LinkedIn
          </label>
          <input
            id="linkedin"
            className={inputCls}
            placeholder="https://linkedin.com/company/..."
            {...register("linkedin")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="googleBusinessProfile">
            Perfil da Empresa no Google
          </label>
          <input
            id="googleBusinessProfile"
            className={inputCls}
            placeholder="Cole a URL fornecida pelo Google"
            {...register("googleBusinessProfile")}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="status">
            Status
          </label>
          <select id="status" className={inputCls} {...register("status")}>
            {CLIENT_STATUSES.map((s) => (
              <option key={s} value={s} className="bg-navy-950">
                {CLIENT_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="startDate">
            Início do contrato
          </label>
          <input
            id="startDate"
            type="date"
            className={inputCls}
            {...register("startDate")}
          />
          {errors.startDate && (
            <p className="mt-1 text-xs text-red-400">
              {errors.startDate.message}
            </p>
          )}
        </div>
      </div>

      <label className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2.5 cursor-pointer">
        <input
          type="checkbox"
          {...register("strategic")}
          className="h-4 w-4 rounded border-white/20 bg-navy-950/60 text-orange-500 accent-orange-500 focus:ring-orange-400/40"
        />
        <span className="text-sm text-navy-100/80">
          Cliente estratégico{" "}
          <span className="text-navy-100/40">
            — exibir como destaque nas propostas comerciais
          </span>
        </span>
      </label>

      <div>
        <label className={labelCls} htmlFor="notes">
          Observações
        </label>
        <textarea
          id="notes"
          rows={3}
          className={`${inputCls} resize-none`}
          placeholder="Anotações internas sobre o cliente..."
          {...register("notes")}
        />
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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar cliente"}
        </button>
      </div>
    </form>
  );
}
