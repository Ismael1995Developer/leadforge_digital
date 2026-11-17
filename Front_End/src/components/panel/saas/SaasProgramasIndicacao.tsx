"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import type {
  GrowthProgramDTO,
  REWARD_TYPES,
} from "@backend/lib/saas-referral/growth";

type RewardType = (typeof REWARD_TYPES)[number];

const campo =
  "w-full rounded-md border border-white/20 bg-white/10 px-3 py-2 text-sm";

const PRODUCT_LABEL: Record<string, string> = {
  leadforge_flow: "LeadForge Flow",
  erp_juridico: "LegisPro",
};

const TYPE_LABEL: Record<RewardType, string> = {
  SEATS: "Assentos extras",
  CREDIT_FIXED: "Crédito em R$",
  CREDIT_PERCENT: "Crédito em % da cobrança",
  DISCOUNT: "Desconto na mensalidade (%)",
};

interface FormState {
  active: boolean;
  rewardType: RewardType;
  /** Assentos, reais ou percentual, conforme o tipo. */
  amount: string;
  months: string;
  validationDays: string;
  maxRewards: string;
  commissionPercent: string;
}

function toForm(p: GrowthProgramDTO): FormState {
  const amount =
    p.rewardType === "CREDIT_FIXED"
      ? String(p.rewardAmount / 100)
      : p.rewardType === "SEATS"
        ? String(p.rewardAmount)
        : String(p.rewardAmount / 100);
  return {
    active: p.active,
    rewardType: p.rewardType,
    amount,
    months: p.rewardMonths === null ? "" : String(p.rewardMonths),
    validationDays: String(p.validationDays),
    maxRewards:
      p.maxRewardsPerReferrer === null ? "" : String(p.maxRewardsPerReferrer),
    commissionPercent:
      p.affiliateCommissionBps === null
        ? ""
        : String(p.affiliateCommissionBps / 100),
  };
}

function toBody(f: FormState) {
  const n = Number(f.amount) || 0;
  return {
    active: f.active,
    rewardType: f.rewardType,
    rewardAmount:
      f.rewardType === "SEATS" ? Math.round(n) : Math.round(n * 100),
    rewardMonths: f.months.trim() ? Math.round(Number(f.months)) : null,
    validationDays: Math.round(Number(f.validationDays) || 0),
    maxRewardsPerReferrer: f.maxRewards.trim()
      ? Math.round(Number(f.maxRewards))
      : null,
    affiliateCommissionBps: f.commissionPercent.trim()
      ? Math.round(Number(f.commissionPercent) * 100)
      : null,
  };
}

const amountLabel: Record<RewardType, string> = {
  SEATS: "Quantidade de assentos",
  CREDIT_FIXED: "Valor do crédito (R$)",
  CREDIT_PERCENT: "Percentual (%)",
  DISCOUNT: "Percentual de desconto (%)",
};

function ProgramaCard({
  program,
  onSaved,
}: {
  program: GrowthProgramDTO;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FormState>(() => toForm(program));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const id = (name: string) => `prog-${program.productKey}-${name}`;
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch(
        `/api/painel/saas/indicacoes/programas/${program.productKey}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toBody(form)),
        },
      );
      if (!res.ok) throw new Error("api");
      setMsg("Regras salvas.");
      onSaved();
    } catch {
      setMsg("Não foi possível salvar. Confira os campos.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={save}
      aria-label={`Regras de ${PRODUCT_LABEL[program.productKey] ?? program.productKey}`}
      className="space-y-3 rounded-lg border border-white/10 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {PRODUCT_LABEL[program.productKey] ?? program.productKey}{" "}
          {program.isDefault ? (
            <Badge variant="default" size="sm">
              Padrão
            </Badge>
          ) : null}
        </h3>
        <label
          htmlFor={id("ativo")}
          className="flex items-center gap-2 text-sm"
        >
          <input
            id={id("ativo")}
            type="checkbox"
            checked={form.active}
            onChange={(e) => set("active", e.target.checked)}
            className="h-4 w-4 accent-orange-400"
          />
          Programa ativo
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={id("tipo")} className="mb-1 block text-xs">
            Benefício de quem indica
          </label>
          <select
            id={id("tipo")}
            className={campo}
            value={form.rewardType}
            onChange={(e) => set("rewardType", e.target.value as RewardType)}
          >
            {(Object.keys(TYPE_LABEL) as RewardType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={id("valor")} className="mb-1 block text-xs">
            {amountLabel[form.rewardType]}
          </label>
          <input
            id={id("valor")}
            type="number"
            min={0}
            step={form.rewardType === "SEATS" ? 1 : 0.01}
            className={campo}
            value={form.amount}
            onChange={(e) => set("amount", e.target.value)}
            required
          />
        </div>
        {form.rewardType === "SEATS" || form.rewardType === "DISCOUNT" ? (
          <div>
            <label htmlFor={id("meses")} className="mb-1 block text-xs">
              Vale por (meses)
            </label>
            <input
              id={id("meses")}
              type="number"
              min={1}
              max={60}
              className={campo}
              value={form.months}
              onChange={(e) => set("months", e.target.value)}
              required={form.rewardType === "SEATS"}
            />
          </div>
        ) : null}
        <div>
          <label htmlFor={id("carencia")} className="mb-1 block text-xs">
            Carência após o pagamento (dias)
          </label>
          <input
            id={id("carencia")}
            type="number"
            min={0}
            max={90}
            className={campo}
            value={form.validationDays}
            onChange={(e) => set("validationDays", e.target.value)}
            required
          />
        </div>
        <div>
          <label htmlFor={id("teto")} className="mb-1 block text-xs">
            Máximo por quem indica (vazio = sem teto)
          </label>
          <input
            id={id("teto")}
            type="number"
            min={1}
            className={campo}
            value={form.maxRewards}
            onChange={(e) => set("maxRewards", e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={id("comissao")} className="mb-1 block text-xs">
            Comissão padrão do afiliado (%)
          </label>
          <input
            id={id("comissao")}
            type="number"
            min={0.01}
            max={50}
            step={0.01}
            className={campo}
            value={form.commissionPercent}
            onChange={(e) => set("commissionPercent", e.target.value)}
          />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={saving}>
          Salvar regras
        </Button>
        {msg ? (
          <p role="status" className="text-sm">
            {msg}
          </p>
        ) : null}
      </div>
    </form>
  );
}

/**
 * Regras de indicação por produto (Feature-038.1). Hoje só guardam a
 * configuração e a carência; a emissão do benefício chega na 038.2.
 */
export function SaasProgramasIndicacao() {
  const [items, setItems] = useState<GrowthProgramDTO[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/indicacoes/programas");
      if (!res.ok) throw new Error("api");
      setItems(((await res.json()) as { items: GrowthProgramDTO[] }).items);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section aria-labelledby="prog-titulo" className="space-y-3">
      <h2 id="prog-titulo" className="text-lg font-semibold">
        Regras de indicação por produto
      </h2>
      <p className="text-sm text-navy-100/70">
        O benefício só é liberado depois do pagamento confirmado e da carência.
        Estorno antes disso cancela a indicação.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-orange-200">
          Não foi possível carregar as regras.
        </p>
      ) : null}
      {items === null && !error ? (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      ) : null}
      {items?.map((program) => (
        <ProgramaCard
          key={program.productKey}
          program={program}
          onSaved={() => void load()}
        />
      ))}
    </section>
  );
}
