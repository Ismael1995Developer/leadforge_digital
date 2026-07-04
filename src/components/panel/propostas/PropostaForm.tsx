"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { createProposalSchema } from "@/lib/propostas/validation";
import type { ProposalDTO } from "@/lib/propostas/types";

interface Pickable {
  id: string;
  name: string;
  price: number;
}
interface ClientOption {
  id: string;
  companyName: string;
}
interface FormValues {
  title: string;
  clientId: string;
  discount: string;
  validUntil: string;
  notes: string;
}

const EMPTY: FormValues = {
  title: "",
  clientId: "",
  discount: "",
  validUntil: "",
  notes: "",
};

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const priceOf = (x: { idealPrice: number | null; minPrice: number | null }) =>
  x.idealPrice ?? x.minPrice ?? 0;

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function PropostaForm({
  onSuccess,
  onCancel,
}: {
  onSuccess: (p: ProposalDTO) => void;
  onCancel: () => void;
}) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [services, setServices] = useState<Pickable[]>([]);
  const [combos, setCombos] = useState<Pickable[]>([]);
  const [selS, setSelS] = useState<Set<string>>(new Set());
  const [selC, setSelC] = useState<Set<string>>(new Set());

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ defaultValues: EMPTY });

  useEffect(() => {
    fetch("/api/painel/clientes?page=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.clients && setClients(j.clients))
      .catch(() => {});
    fetch("/api/painel/servicos")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (j) =>
          j?.services &&
          setServices(
            j.services.map(
              (
                s: Pickable & {
                  idealPrice: number | null;
                  minPrice: number | null;
                },
              ) => ({
                id: s.id,
                name: s.name,
                price: priceOf(s),
              }),
            ),
          ),
      )
      .catch(() => {});
    fetch("/api/painel/combos")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (j) =>
          j?.combos &&
          setCombos(
            j.combos.map(
              (
                c: Pickable & {
                  idealPrice: number | null;
                  minPrice: number | null;
                },
              ) => ({
                id: c.id,
                name: c.name,
                price: priceOf(c),
              }),
            ),
          ),
      )
      .catch(() => {});
  }, []);

  const toggle = (
    set: Set<string>,
    setter: (s: Set<string>) => void,
    id: string,
  ) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setter(next);
  };

  const discountStr = watch("discount");
  const previewTotal = useMemo(() => {
    const sum =
      combos.filter((c) => selC.has(c.id)).reduce((a, c) => a + c.price, 0) +
      services.filter((s) => selS.has(s.id)).reduce((a, s) => a + s.price, 0);
    const disc = Number(String(discountStr).replace(",", ".")) || 0;
    return Math.max(0, sum - disc);
  }, [combos, services, selC, selS, discountStr]);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const payload = {
      ...values,
      serviceIds: [...selS],
      comboIds: [...selC],
    };
    const parsed = createProposalSchema.safeParse(payload);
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
      const res = await fetch("/api/painel/propostas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao criar proposta");
      onSuccess(json.proposal);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  const picker = (
    title: string,
    items: Pickable[],
    set: Set<string>,
    setter: (s: Set<string>) => void,
  ) => (
    <div>
      <label className={labelCls}>{title}</label>
      {items.length === 0 ? (
        <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
          Nada cadastrado.
        </p>
      ) : (
        <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-navy-950/40 p-2">
          {items.map((it) => (
            <label
              key={it.id}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm text-navy-100/80 hover:bg-white/5"
            >
              <input
                type="checkbox"
                className="h-4 w-4 accent-orange-500"
                checked={set.has(it.id)}
                onChange={() => toggle(set, setter, it.id)}
              />
              <span className="flex-1">{it.name}</span>
              <span className="text-xs text-navy-100/40">
                {it.price > 0 ? brl.format(it.price) : "—"}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="title">
          Título da proposta *
        </label>
        <input
          id="title"
          className={inputCls}
          placeholder="Ex.: Proposta — Salão da Ana"
          {...register("title")}
        />
        {errors.title && (
          <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>
        )}
      </div>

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

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {picker("Combos", combos, selC, setSelC)}
        {picker("Serviços", services, selS, setSelS)}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="discount">
            Desconto (R$)
          </label>
          <input
            id="discount"
            type="number"
            step="0.01"
            className={inputCls}
            {...register("discount")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="validUntil">
            Válida até
          </label>
          <input
            id="validUntil"
            type="date"
            className={inputCls}
            {...register("validUntil")}
          />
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
          placeholder="Condições, prazos, escopo extra..."
          {...register("notes")}
        />
      </div>

      <div className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-4 py-3">
        <span className="text-sm text-navy-100/60">Total estimado</span>
        <span className="text-lg font-bold text-emerald-300">
          {brl.format(previewTotal)}
        </span>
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
          {isSubmitting ? "Gerando..." : "Gerar proposta"}
        </button>
      </div>
    </form>
  );
}
