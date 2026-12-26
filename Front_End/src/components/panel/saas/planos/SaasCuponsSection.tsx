"use client";

import { useCallback, useEffect, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";
import type {
  AdminCouponDTO,
  CouponSimulation,
} from "@backend/lib/saas-coupons/repository";
import { toIso, toLocalInput } from "../dates";

const URL_BASE = "/api/painel/saas/cupons";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const PRODUCTS = [
  { key: "leadforge_flow", label: "LeadForge Flow" },
  { key: "erp_juridico", label: "Legispro" },
] as const;
const PLANS = ["free", "plus", "premium"] as const;

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

interface FormState {
  code: string;
  description: string;
  discountType: "PERCENT" | "FIXED";
  percent: string;
  fixed: string; // valor mascarado em reais
  packages: string[];
  products: string[];
  durationCycles: string;
  validFrom: string;
  validUntil: string;
  usageLimit: string;
  status: "ACTIVE" | "PAUSED";
  /** Motivo de recuperação (remarketing); vazio = cupom comum. */
  remarketingReason: string;
}

const REMARKETING_REASONS: Array<[string, string]> = [
  ["TRIAL_ENDING", "Teste acabando"],
  ["TRIAL_ENDED", "Teste vencido sem contratar"],
  ["PAYMENT_PENDING", "Pagamento pendente ou em atraso"],
  ["CANCELED", "Cancelamento pedido"],
  ["INACTIVE", "Cliente inativo"],
  ["ONBOARDING_ABANDONED", "Primeiros passos parados"],
];

const EMPTY: FormState = {
  code: "",
  description: "",
  discountType: "PERCENT",
  percent: "10",
  fixed: "",
  packages: [],
  products: [],
  durationCycles: "1",
  validFrom: "",
  validUntil: "",
  usageLimit: "",
  status: "ACTIVE",
  remarketingReason: "",
};

function fromRow(row: AdminCouponDTO): FormState {
  return {
    code: row.code,
    description: row.description ?? "",
    discountType: row.discountType,
    percent: row.discountType === "PERCENT" ? String(row.discountValue) : "10",
    fixed:
      row.discountType === "FIXED"
        ? formatCurrencyValue(row.discountValue / 100)
        : "",
    packages: row.packages,
    products: row.products,
    durationCycles: String(row.durationCycles),
    validFrom: toLocalInput(row.validFrom),
    validUntil: toLocalInput(row.validUntil),
    usageLimit: row.usageLimit === null ? "" : String(row.usageLimit),
    status: row.status,
    remarketingReason: row.remarketingReason ?? "",
  };
}

function toBody(form: FormState) {
  return {
    code: form.code.trim(),
    description: form.description.trim() || null,
    discountType: form.discountType,
    discountValue:
      form.discountType === "PERCENT"
        ? Number(form.percent)
        : Math.round(currencyToNumber(form.fixed) * 100),
    packages: form.packages,
    products: form.products,
    durationCycles: Number(form.durationCycles) || 1,
    validFrom: toIso(form.validFrom),
    validUntil: toIso(form.validUntil),
    usageLimit: form.usageLimit.trim() ? Number(form.usageLimit) : null,
    status: form.status,
    remarketingReason: form.remarketingReason || null,
  };
}

function discountLabel(row: AdminCouponDTO): string {
  const value =
    row.discountType === "PERCENT"
      ? `${row.discountValue}%`
      : brl(row.discountValue);
  return `${value} por ${row.durationCycles} ${row.durationCycles === 1 ? "ciclo" : "ciclos"}`;
}

function audience(row: AdminCouponDTO, labels: Record<string, string>): string {
  const packs = row.packages.length
    ? row.packages.map((p) => labels[p as keyof typeof labels] ?? p).join(", ")
    : "Todos os planos";
  const prods = row.products.length
    ? row.products
        .map((p) => PRODUCTS.find((x) => x.key === p)?.label ?? p)
        .join(", ")
    : "todos os produtos";
  return `${packs} · ${prods}`;
}

function toggle(list: string[], value: string, on: boolean): string[] {
  return on ? [...new Set([...list, value])] : list.filter((v) => v !== value);
}

function Check({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-orange-400"
      />
      {label}
    </label>
  );
}

/**
 * Cupons e descontos de plano (Feature-020.4), na aba Planos. Cadastra, edita,
 * pausa e apaga; a simulação usa o preço da oferta publicada, calculado no
 * servidor. O cupom é aplicado na cobrança pelo servidor
 * (Feature-038.3); a tela explica como o cliente o usa.
 */
export function SaasCuponsSection() {
  const packageLabels = usePackageLabels();
  const [items, setItems] = useState<AdminCouponDTO[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<{
    id: string | null;
    used: boolean;
    form: FormState;
  } | null>(null);
  const [removing, setRemoving] = useState<AdminCouponDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [simCode, setSimCode] = useState("");
  const [simProduct, setSimProduct] = useState("leadforge_flow");
  const [simPackage, setSimPackage] = useState("plus");
  const [simCycle, setSimCycle] = useState("monthly");
  const [simResult, setSimResult] = useState<
    CouponSimulation | { error: string } | null
  >(null);
  const [simulating, setSimulating] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    (async () => {
      try {
        const res = await fetch(URL_BASE, { signal: controller.signal });
        if (!res.ok) throw new Error("api");
        setItems(((await res.json()) as { items: AdminCouponDTO[] }).items);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reload]);

  const closeForm = useCallback(() => {
    setEditing(null);
    setFormError(null);
  }, []);

  async function save() {
    if (!editing) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await fetch(
        editing.id ? `${URL_BASE}/${editing.id}` : URL_BASE,
        {
          method: editing.id ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toBody(editing.form)),
        },
      );
      if (res.ok) {
        setDone(editing.id ? "Cupom atualizado." : "Cupom criado.");
        closeForm();
        setReload((n) => n + 1);
        return;
      }
      setFormError(
        res.status === 409
          ? "Já existe um cupom com este código."
          : res.status === 400
            ? "Confira os campos: código (3 a 30 letras, números, - ou _), percentual de 1 a 90 e as datas."
            : "Não foi possível salvar agora. Tente de novo.",
      );
    } catch {
      setFormError("Não foi possível salvar agora. Tente de novo.");
    } finally {
      setSaving(false);
    }
  }

  async function setStatus(row: AdminCouponDTO, status: "ACTIVE" | "PAUSED") {
    setMessage(null);
    setDone(null);
    try {
      const res = await fetch(`${URL_BASE}/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("api");
      setDone(status === "ACTIVE" ? "Cupom ativado." : "Cupom pausado.");
      setReload((n) => n + 1);
    } catch {
      setMessage("Não foi possível alterar o cupom agora.");
    }
  }

  async function remove() {
    if (!removing) return;
    setSaving(true);
    try {
      const res = await fetch(`${URL_BASE}/${removing.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("api");
      setDone("Cupom excluído.");
      setRemoving(null);
      setReload((n) => n + 1);
    } catch {
      setMessage("Não foi possível excluir agora.");
      setRemoving(null);
    } finally {
      setSaving(false);
    }
  }

  async function simulate() {
    setSimulating(true);
    setSimResult(null);
    try {
      const res = await fetch(`${URL_BASE}/simular`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: simCode.trim(),
          productKey: simProduct,
          packageCode: simPackage,
          billingCycle: simCycle,
        }),
      });
      if (res.ok) {
        setSimResult((await res.json()) as CouponSimulation);
      } else {
        setSimResult({
          error:
            res.status === 400
              ? "A oferta publicada não tem preço para essa escolha."
              : "Não foi possível simular agora.",
        });
      }
    } catch {
      setSimResult({ error: "Não foi possível simular agora." });
    } finally {
      setSimulating(false);
    }
  }

  const form = editing?.form;
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setEditing((e) => (e ? { ...e, form: { ...e.form, [key]: value } } : e));

  return (
    <section aria-labelledby="cupons-titulo" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="cupons-titulo" className="text-base font-semibold">
            Cupons e descontos
          </h2>
          <p className="max-w-3xl text-sm text-navy-100/70">
            Cadastre cupons de desconto por plano e produto. O cliente digita o
            código ao contratar, ou entra por um link{" "}
            <code>/assinar?produto=…&amp;cupom=CÓDIGO</code>. O desconto é
            calculado e aplicado no servidor na primeira cobrança e nas
            renovações (pelos ciclos do cupom), e nunca deixa a cobrança abaixo
            de R$ 1,00.
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            setDone(null);
            setEditing({ id: null, used: false, form: EMPTY });
          }}
        >
          Novo cupom
        </Button>
      </div>

      {done ? (
        <p role="status" className="text-sm text-emerald-300">
          {done}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-orange-200">
          {message}
        </p>
      ) : null}

      {loading ? (
        <div aria-busy="true" aria-live="polite">
          <Skeleton className="h-16 w-full bg-white/10" />
          <span className="sr-only">Carregando cupons</span>
        </div>
      ) : null}

      {!loading && error ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-orange-200">
            Não foi possível carregar os cupons.
          </p>
          <Button
            type="button"
            variant="outline"
            className="text-orange-300"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      ) : null}

      {!loading && !error && items && items.length === 0 ? (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum cupom ainda. Crie o primeiro para oferecer um desconto de
          plano.
        </p>
      ) : null}

      {!loading && !error && items && items.length > 0 ? (
        <ul className="space-y-3">
          {items.map((row) => (
            <li key={row.id}>
              <Card className="border-white/10 bg-white/5">
                <CardContent className="space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-mono text-base font-semibold">
                      {row.code}
                    </h3>
                    <Badge
                      variant={row.status === "ACTIVE" ? "success" : "warning"}
                      size="sm"
                    >
                      {row.status === "ACTIVE" ? "Ativo" : "Pausado"}
                    </Badge>
                    {row.remarketingReason && (
                      <Badge variant="default">Remarketing</Badge>
                    )}
                    {row.agreement && <Badge variant="default">Convênio</Badge>}
                  </div>
                  <p className="text-sm text-navy-100/80">
                    {discountLabel(row)} · {audience(row, packageLabels)}
                  </p>
                  <p className="text-xs text-navy-100/60">
                    Usos: {row.usageCount}
                    {row.usageLimit !== null ? ` de ${row.usageLimit}` : ""}
                    {row.validUntil
                      ? ` · vale até ${new Date(row.validUntil).toLocaleDateString("pt-BR")}`
                      : ""}
                    {row.description ? ` · ${row.description}` : ""}
                  </p>
                  {row.agreement ? (
                    <p className="text-xs text-navy-100/60">
                      Este cupom é mantido pela aba Convênios. As condições de
                      cada cliente ficam na adesão dele.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setStatus(
                            row,
                            row.status === "ACTIVE" ? "PAUSED" : "ACTIVE",
                          )
                        }
                      >
                        {row.status === "ACTIVE" ? "Pausar" : "Ativar"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setDone(null);
                          setEditing({
                            id: row.id,
                            used: row.usageCount > 0,
                            form: fromRow(row),
                          });
                        }}
                      >
                        Editar
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className="text-red-300"
                        onClick={() => setRemoving(row)}
                      >
                        Excluir
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}

      <Card className="border-white/10 bg-white/5">
        <CardContent className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Simular desconto</h3>
          <p className="text-xs text-navy-100/60">
            Usa o preço da oferta publicada, calculado pelo servidor.
          </p>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label
                htmlFor="sim-codigo"
                className="mb-1 block text-xs text-navy-100/60"
              >
                Código
              </label>
              <input
                id="sim-codigo"
                className={fieldCls}
                value={simCode}
                onChange={(e) => setSimCode(e.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="sim-produto"
                className="mb-1 block text-xs text-navy-100/60"
              >
                Produto
              </label>
              <select
                id="sim-produto"
                className={fieldCls}
                value={simProduct}
                onChange={(e) => setSimProduct(e.target.value)}
              >
                {PRODUCTS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="sim-plano"
                className="mb-1 block text-xs text-navy-100/60"
              >
                Plano
              </label>
              <select
                id="sim-plano"
                className={fieldCls}
                value={simPackage}
                onChange={(e) => setSimPackage(e.target.value)}
              >
                {PLANS.map((p) => (
                  <option key={p} value={p}>
                    {packageLabels[p]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="sim-ciclo"
                className="mb-1 block text-xs text-navy-100/60"
              >
                Ciclo
              </label>
              <select
                id="sim-ciclo"
                className={fieldCls}
                value={simCycle}
                onChange={(e) => setSimCycle(e.target.value)}
              >
                <option value="monthly">Mensal</option>
                <option value="yearly">Anual</option>
              </select>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={simulating || simCode.trim().length < 3}
            onClick={simulate}
          >
            {simulating ? "Simulando…" : "Simular"}
          </Button>
          {simResult ? (
            "error" in simResult ? (
              <p role="alert" className="text-sm text-orange-200">
                {simResult.error}
              </p>
            ) : simResult.ok ? (
              <p role="status" className="text-sm text-emerald-300">
                De {brl(simResult.baseCents)} por {brl(simResult.finalCents)}{" "}
                (desconto de {brl(simResult.discountCents)}) por{" "}
                {simResult.durationCycles}{" "}
                {simResult.durationCycles === 1 ? "ciclo" : "ciclos"}.
              </p>
            ) : (
              <p role="status" className="text-sm text-amber-200">
                {simResult.message}
              </p>
            )
          ) : null}
        </CardContent>
      </Card>

      {editing && form ? (
        <Modal
          title={editing.id ? "Editar cupom" : "Novo cupom"}
          onClose={() => (saving ? undefined : closeForm())}
          contentClassName="max-w-2xl"
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={closeForm}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={saving || form.code.trim().length < 3}
                onClick={save}
              >
                {saving ? "Salvando…" : "Salvar"}
              </Button>
            </div>
          }
        >
          <div className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="cp-codigo"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Código
                </label>
                <input
                  id="cp-codigo"
                  className={fieldCls}
                  maxLength={30}
                  value={form.code}
                  disabled={editing.used}
                  onChange={(e) => set("code", e.target.value.toUpperCase())}
                />
                {editing.used ? (
                  <p className="mt-1 text-xs text-navy-100/60">
                    Cupom já usado: o código não muda.
                  </p>
                ) : null}
              </div>
              <div>
                <label
                  htmlFor="cp-descricao"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Descrição (opcional)
                </label>
                <input
                  id="cp-descricao"
                  className={fieldCls}
                  maxLength={200}
                  value={form.description}
                  onChange={(e) => set("description", e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="cp-tipo"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Tipo de desconto
                </label>
                <select
                  id="cp-tipo"
                  className={fieldCls}
                  value={form.discountType}
                  onChange={(e) =>
                    set("discountType", e.target.value as "PERCENT" | "FIXED")
                  }
                >
                  <option value="PERCENT">Percentual</option>
                  <option value="FIXED">Valor fixo</option>
                </select>
              </div>
              <div>
                {form.discountType === "PERCENT" ? (
                  <>
                    <label
                      htmlFor="cp-percentual"
                      className="mb-1 block text-xs text-navy-100/60"
                    >
                      Percentual (1 a 90)
                    </label>
                    <input
                      id="cp-percentual"
                      type="number"
                      min={1}
                      max={90}
                      className={fieldCls}
                      value={form.percent}
                      onChange={(e) => set("percent", e.target.value)}
                    />
                  </>
                ) : (
                  <>
                    <label
                      htmlFor="cp-valor"
                      className="mb-1 block text-xs text-navy-100/60"
                    >
                      Valor do desconto
                    </label>
                    <CurrencyInput
                      id="cp-valor"
                      value={form.fixed}
                      onChange={(v) => set("fixed", v)}
                    />
                  </>
                )}
              </div>
              <div>
                <label
                  htmlFor="cp-ciclos"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Vale por quantos ciclos
                </label>
                <input
                  id="cp-ciclos"
                  type="number"
                  min={1}
                  max={24}
                  className={fieldCls}
                  value={form.durationCycles}
                  onChange={(e) => set("durationCycles", e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="cp-remarketing"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Remarketing (recuperar cliente)
                </label>
                <select
                  id="cp-remarketing"
                  className={fieldCls}
                  value={form.remarketingReason}
                  onChange={(e) => set("remarketingReason", e.target.value)}
                >
                  <option value="">Cupom comum (não é de remarketing)</option>
                  {REMARKETING_REASONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs text-navy-100/60">
                Vale para (sem nenhum marcado, vale para todos)
              </legend>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {PLANS.map((p) => (
                  <Check
                    key={p}
                    id={`cp-plano-${p}`}
                    label={`Plano ${packageLabels[p]}`}
                    checked={form.packages.includes(p)}
                    onChange={(on) =>
                      set("packages", toggle(form.packages, p, on))
                    }
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {PRODUCTS.map((p) => (
                  <Check
                    key={p.key}
                    id={`cp-produto-${p.key}`}
                    label={p.label}
                    checked={form.products.includes(p.key)}
                    onChange={(on) =>
                      set("products", toggle(form.products, p.key, on))
                    }
                  />
                ))}
              </div>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="cp-inicio"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Começa em (opcional)
                </label>
                <input
                  id="cp-inicio"
                  type="datetime-local"
                  className={fieldCls}
                  value={form.validFrom}
                  onChange={(e) => set("validFrom", e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="cp-fim"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Vence em (opcional)
                </label>
                <input
                  id="cp-fim"
                  type="datetime-local"
                  className={fieldCls}
                  value={form.validUntil}
                  onChange={(e) => set("validUntil", e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="cp-limite"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Limite de usos (opcional)
                </label>
                <input
                  id="cp-limite"
                  type="number"
                  min={1}
                  className={fieldCls}
                  value={form.usageLimit}
                  onChange={(e) => set("usageLimit", e.target.value)}
                />
              </div>
            </div>

            {formError ? (
              <p role="alert" className="text-orange-200">
                {formError}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {removing ? (
        <Modal
          title="Excluir cupom?"
          onClose={() => (saving ? undefined : setRemoving(null))}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setRemoving(null)}
                autoFocus
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={saving}
                onClick={remove}
              >
                {saving ? "Excluindo…" : "Excluir"}
              </Button>
            </div>
          }
        >
          <p className="text-sm">
            O cupom <strong>{removing.code}</strong> deixa de valer e sai da
            lista. O código fica livre para ser usado de novo.
          </p>
        </Modal>
      ) : null}
    </section>
  );
}
