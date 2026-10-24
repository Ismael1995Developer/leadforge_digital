"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { ShieldCheck, Eye, EyeOff, Copy, Check } from "lucide-react";
import { createAccessSchema } from "@backend/lib/acessos/validation";
import {
  ACCESS_STATUSES,
  ACCESS_STATUS_LABELS,
  ACCESS_PLATFORMS,
  type AccessStatus,
  type AccessDTO,
} from "@backend/lib/acessos/types";

interface ClientOption {
  id: string;
  companyName: string;
}

interface FormValues {
  platform: string;
  identifier: string;
  status: AccessStatus;
  holder: string;
  url: string;
  clientId: string;
  password: string;
  notes: string;
}

const EMPTY: FormValues = {
  platform: "",
  identifier: "",
  status: "PENDING",
  holder: "",
  url: "",
  clientId: "",
  password: "",
  notes: "",
};

function dtoToForm(a: AccessDTO): FormValues {
  return {
    platform: a.platform,
    identifier: a.identifier ?? "",
    status: a.status,
    holder: a.holder ?? "",
    url: a.url ?? "",
    clientId: a.clientId ?? "",
    password: "", // carregada à parte (GET por id) em modo edição
    notes: a.notes ?? "",
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function AccessForm({
  initial,
  onSuccess,
  onCancel,
}: {
  initial?: AccessDTO;
  onSuccess: (a: AccessDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [showPwd, setShowPwd] = useState(false);
  const [copied, setCopied] = useState(false);

  const platformOptions =
    initial?.platform && !ACCESS_PLATFORMS.includes(initial.platform)
      ? [initial.platform, ...ACCESS_PLATFORMS]
      : ACCESS_PLATFORMS;

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });

  useEffect(() => {
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.clients && setClients(j.clients))
      .catch(() => {});
  }, []);

  // Em edição, carrega a senha decifrada (só vem no GET por id).
  useEffect(() => {
    if (!initial?.id) return;
    fetch(`/api/painel/acessos/${initial.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.access?.password) setValue("password", j.access.password);
      })
      .catch(() => {});
  }, [initial?.id, setValue]);

  const copyPwd = async () => {
    const val = watch("password");
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard indisponível */
    }
  };

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const parsed = createAccessSchema.safeParse(values);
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
        isEdit ? `/api/painel/acessos/${initial!.id}` : "/api/painel/acessos",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar acesso");
      onSuccess(json.access);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="platform">
            Plataforma *
          </label>
          <input
            id="platform"
            list="access-platforms"
            className={inputCls}
            placeholder="Ex.: Meta Ads"
            {...register("platform")}
          />
          <datalist id="access-platforms">
            {platformOptions.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {errors.platform && (
            <p className="mt-1 text-xs text-red-400">
              {errors.platform.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="status">
            Situação
          </label>
          <select id="status" className={inputCls} {...register("status")}>
            {ACCESS_STATUSES.map((s) => (
              <option key={s} value={s} className="bg-navy-950">
                {ACCESS_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {clients.length > 0 && (
        <div>
          <label className={labelCls} htmlFor="clientId">
            Cliente
          </label>
          <select id="clientId" className={inputCls} {...register("clientId")}>
            <option value="" className="bg-navy-950">
              — (acesso interno / agência)
            </option>
            {clients.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {c.companyName}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="identifier">
            Usuário / login
          </label>
          <input
            id="identifier"
            className={inputCls}
            placeholder="e-mail ou usuário (sem senha)"
            {...register("identifier")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="holder">
            Quem tem o acesso
          </label>
          <input
            id="holder"
            className={inputCls}
            placeholder="Ex.: Agência, Cliente..."
            {...register("holder")}
          />
        </div>
      </div>

      <div>
        <label className={labelCls} htmlFor="url">
          Link da plataforma
        </label>
        <input
          id="url"
          className={inputCls}
          placeholder="https://..."
          {...register("url")}
        />
      </div>

      <div>
        <label className={labelCls} htmlFor="password">
          Senha {isEdit && "(em branco mantém a atual)"}
        </label>
        <div className="relative">
          <input
            id="password"
            type={showPwd ? "text" : "password"}
            autoComplete="new-password"
            className={`${inputCls} pr-16`}
            placeholder="••••••••"
            {...register("password")}
          />
          <div className="absolute inset-y-0 right-2 flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              title={showPwd ? "Ocultar" : "Mostrar"}
              className="rounded p-1 text-navy-100/40 transition-colors hover:text-white"
            >
              {showPwd ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={copyPwd}
              title="Copiar senha"
              className="rounded p-1 text-navy-100/40 transition-colors hover:text-white"
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>

      <div>
        <label className={labelCls} htmlFor="notes">
          Observações
        </label>
        <textarea
          id="notes"
          rows={2}
          className={`${inputCls} resize-none`}
          {...register("notes")}
        />
      </div>

      <p className="flex items-start gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200/80">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />A senha é
        guardada <strong>criptografada (AES-256)</strong> e só é exibida para
        usuários autenticados. Ainda assim, evite reaproveitar senhas entre
        serviços.
      </p>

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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Adicionar"}
        </button>
      </div>
    </form>
  );
}
