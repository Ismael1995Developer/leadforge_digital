"use client";

import { useCallback, useEffect, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Modal } from "@frontend/components/panel/Modal";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { BR_STATES } from "@backend/lib/prospect/scrape/br-locations";
import type {
  AdminAgreementDTO,
  AdminAgreementList,
} from "@backend/lib/saas-agreements/admin";
import type { AgreementRuleType } from "@backend/lib/saas-agreements/rules";
import { formatSaoPaulo } from "../dates";
import { ADESOES_EVENT, CONVENIOS_URL, fieldCls, labelCls, send } from "./api";
import {
  bodyFromForm,
  describeRules,
  EMPTY_FORM,
  formFromAgreement,
  type ConvenioForm,
} from "./convenio-form";

const STATUS = {
  ACTIVE: { label: "Ativo", variant: "success" },
  PAUSED: { label: "Pausado", variant: "warning" },
  ENDED: { label: "Encerrado", variant: "default" },
} as const;

const PLANS = ["free", "plus", "premium"] as const;

const toggle = (list: string[], value: string, on: boolean) =>
  on ? [...new Set([...list, value])] : list.filter((v) => v !== value);

function Check(props: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label htmlFor={props.id} className="flex items-center gap-2 text-sm">
      <input
        id={props.id}
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        className="h-4 w-4 accent-orange-400"
      />
      {props.label}
    </label>
  );
}

/** Uma regra: a chave liga o bloco e mostra os parâmetros dela. */
function RuleBlock(props: {
  type: AgreementRuleType;
  label: string;
  form: ConvenioForm;
  onToggle: (type: AgreementRuleType, on: boolean) => void;
  children?: React.ReactNode;
}) {
  const on = props.form.on[props.type];
  return (
    <div className="space-y-3 rounded-lg border border-white/10 p-3">
      <Check
        id={`cv-regra-${props.type}`}
        label={props.label}
        checked={on}
        onChange={(v) => props.onToggle(props.type, v)}
      />
      {on && props.children ? props.children : null}
    </div>
  );
}

/**
 * Convênios (Feature-078): cadastro e regras. As regras são montadas em
 * blocos; combinação nova não pede programação. Editar vale só para novas
 * adesões: cada cliente guarda as condições de quando aderiu.
 */
export function SaasConveniosSection() {
  const packageLabels = usePackageLabels() as Record<string, string>;
  const [list, setList] = useState<AdminAgreementList | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<{
    id: string | null;
    form: ConvenioForm;
  } | null>(null);
  const [ending, setEnding] = useState<AdminAgreementDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetch(CONVENIOS_URL, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("api");
        setList((await res.json()) as AdminAgreementList);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
  }, [reload]);

  // Aprovar ou rejeitar uma adesão muda as contagens daqui.
  useEffect(() => {
    const again = () => setReload((n) => n + 1);
    window.addEventListener(ADESOES_EVENT, again);
    return () => window.removeEventListener(ADESOES_EVENT, again);
  }, []);

  const close = useCallback(() => {
    setEditing(null);
    setFormError(null);
  }, []);

  async function save() {
    if (!editing) return;
    setSaving(true);
    setFormError(null);
    const res = await send(
      editing.id ? `${CONVENIOS_URL}/${editing.id}` : CONVENIOS_URL,
      editing.id ? "PATCH" : "POST",
      bodyFromForm(editing.form, !editing.id),
    );
    setSaving(false);
    if ("error" in res) {
      setFormError(res.error);
      return;
    }
    setDone(editing.id ? "Convênio atualizado." : "Convênio criado.");
    close();
    setReload((n) => n + 1);
  }

  async function setStatus(
    row: AdminAgreementDTO,
    status: AdminAgreementDTO["status"],
  ) {
    setDone(null);
    setMessage(null);
    setSaving(true);
    const res = await send(`${CONVENIOS_URL}/${row.id}`, "PATCH", { status });
    setSaving(false);
    setEnding(null);
    if ("error" in res) {
      setMessage(res.error);
      return;
    }
    setDone(
      status === "ACTIVE"
        ? "Convênio ativado."
        : status === "PAUSED"
          ? "Convênio pausado: quem já aderiu mantém o desconto."
          : "Convênio encerrado.",
    );
    setReload((n) => n + 1);
  }

  async function copyLink(code: string) {
    const link = `${window.location.origin}/testar?produto=erp_juridico&convenio=${encodeURIComponent(code)}`;
    setMessage(null);
    try {
      await navigator.clipboard.writeText(link);
      setDone("Link copiado.");
    } catch {
      setDone(link);
    }
  }

  const form = editing?.form;
  const set = (patch: Partial<ConvenioForm>) =>
    setEditing((e) => (e ? { ...e, form: { ...e.form, ...patch } } : e));
  const onToggle = (type: AgreementRuleType, on: boolean) =>
    setEditing((e) =>
      e
        ? {
            ...e,
            form: { ...e.form, on: { ...e.form.on, [type]: on } },
          }
        : e,
    );

  const trial = list?.trial;
  const trialWarning = (days: number): string | null =>
    !trial
      ? null
      : !trial.enabled
        ? "O teste grátis está desligado: os dias do convênio não serão concedidos."
        : days > trial.maxDays
          ? `A versão publicada do LegisPro permite até ${trial.maxDays} dias de teste. Com ${days} dias, o convênio será recusado até você publicar uma versão maior.`
          : null;

  return (
    <section aria-labelledby="convenios-titulo" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="convenios-titulo" className="text-base font-semibold">
            Convênios do LegisPro
          </h2>
          <p className="max-w-3xl text-sm text-navy-100/70">
            Cadastre parceiros como caixas de assistência e associações. O
            cliente usa o código no link do teste (dias grátis) ou no campo de
            cupom ao assinar (desconto).
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            setDone(null);
            setEditing({ id: null, form: EMPTY_FORM });
          }}
        >
          Novo convênio
        </Button>
      </div>

      {done ? (
        <p role="status" className="break-all text-sm text-emerald-300">
          {done}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-orange-200">
          {message}
        </p>
      ) : null}

      {failed ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-orange-200">
            Não foi possível carregar os convênios.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      ) : !list ? (
        <div aria-busy="true" aria-live="polite">
          <Skeleton className="h-16 w-full bg-white/10" />
          <span className="sr-only">Carregando convênios</span>
        </div>
      ) : list.items.length === 0 ? (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum convênio ainda.
        </p>
      ) : (
        <ul className="space-y-3">
          {list.items.map((row) => {
            const days = row.rules.find((r) => r.type === "trial")?.days;
            const warning =
              days && row.status === "ACTIVE" ? trialWarning(days) : null;
            return (
              <li key={row.id}>
                <Card className="border-white/10 bg-white/5">
                  <CardContent className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">
                        {row.partnerName}{" "}
                        <span className="font-mono text-sm text-navy-100/70">
                          {row.code}
                        </span>
                      </h3>
                      <Badge variant={STATUS[row.status].variant} size="sm">
                        {STATUS[row.status].label}
                      </Badge>
                    </div>
                    <p className="text-sm text-navy-100/80">
                      {describeRules(row, packageLabels).join(" · ")}
                    </p>
                    <p className="text-xs text-navy-100/60">
                      Aprovadas: {row.counts.approved} · Em análise:{" "}
                      {row.counts.pending}
                      {row.usageLimit !== null
                        ? ` · limite de ${row.usageLimit}`
                        : ""}
                      {row.validUntil
                        ? ` · novas adesões até ${formatSaoPaulo(row.validUntil)}`
                        : ""}
                    </p>
                    {warning ? (
                      <p role="status" className="text-sm text-amber-200">
                        {warning}
                      </p>
                    ) : null}
                    {row.status !== "ENDED" ? (
                      <div className="flex flex-wrap gap-2">
                        {days ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void copyLink(row.code)}
                          >
                            Copiar link do teste
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            setDone(null);
                            setEditing({
                              id: row.id,
                              form: formFromAgreement(row),
                            });
                          }}
                        >
                          Editar
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={saving}
                          onClick={() =>
                            void setStatus(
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
                          className="text-red-300"
                          onClick={() => setEnding(row)}
                        >
                          Encerrar
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {ending ? (
        <Modal
          title={`Encerrar o convênio ${ending.partnerName}?`}
          onClose={() => (saving ? undefined : setEnding(null))}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEnding(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={saving}
                onClick={() => void setStatus(ending, "ENDED")}
              >
                {saving ? "Encerrando…" : "Encerrar convênio"}
              </Button>
            </div>
          }
        >
          <div className="space-y-2 text-sm">
            <p>
              Isto é definitivo. Todos ficam sem desconto a partir da próxima
              cobrança (adesões aprovadas: {ending.counts.approved}; em análise:{" "}
              {ending.counts.pending}). Quem tinha desconto ativo recebe um
              e-mail.
            </p>
            <p className="text-navy-100/70">
              Para só parar de aceitar gente nova, use Pausar.
            </p>
          </div>
        </Modal>
      ) : null}

      {editing && form ? (
        <Modal
          title={editing.id ? `Editar ${form.code}` : "Novo convênio"}
          onClose={() => (saving ? undefined : close())}
          contentClassName="max-w-2xl"
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={close}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={
                  saving ||
                  form.code.trim().length < 3 ||
                  form.partnerName.trim().length < 2
                }
                onClick={() => void save()}
              >
                {saving ? "Salvando…" : "Salvar"}
              </Button>
            </div>
          }
        >
          <div className="space-y-4 text-sm">
            {editing.id ? (
              <p className="rounded-lg border border-white/10 bg-white/5 p-3 text-navy-100/80">
                A mudança vale só para novas adesões. Quem já aderiu mantém as
                condições de quando entrou.
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="cv-nome" className={labelCls}>
                  Nome do parceiro
                </label>
                <input
                  id="cv-nome"
                  className={fieldCls}
                  maxLength={120}
                  value={form.partnerName}
                  onChange={(e) => set({ partnerName: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="cv-codigo" className={labelCls}>
                  Código (não muda depois)
                </label>
                <input
                  id="cv-codigo"
                  className={fieldCls}
                  maxLength={30}
                  disabled={editing.id !== null}
                  value={form.code}
                  onChange={(e) => set({ code: e.target.value.toUpperCase() })}
                />
              </div>
            </div>

            <fieldset className="space-y-3">
              <legend className="mb-2 font-medium">
                O que o cliente ganha
              </legend>
              <RuleBlock
                type="trial"
                label="Dias grátis no teste"
                form={form}
                onToggle={onToggle}
              >
                <div className="max-w-40">
                  <label htmlFor="cv-dias" className={labelCls}>
                    Dias (1 a 90)
                  </label>
                  <input
                    id="cv-dias"
                    type="number"
                    min={1}
                    max={90}
                    className={fieldCls}
                    value={form.trialDays}
                    onChange={(e) => set({ trialDays: e.target.value })}
                  />
                </div>
                {trialWarning(Number(form.trialDays)) ? (
                  <p role="status" className="text-amber-200">
                    {trialWarning(Number(form.trialDays))}
                  </p>
                ) : null}
              </RuleBlock>
              <RuleBlock
                type="discount"
                label="Desconto na assinatura"
                form={form}
                onToggle={onToggle}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="cv-tipo" className={labelCls}>
                      Tipo
                    </label>
                    <select
                      id="cv-tipo"
                      className={fieldCls}
                      value={form.discountType}
                      onChange={(e) =>
                        set({
                          discountType: e.target.value as "PERCENT" | "FIXED",
                        })
                      }
                    >
                      <option value="PERCENT">Percentual</option>
                      <option value="FIXED">Valor fixo por cobrança</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="cv-valor" className={labelCls}>
                      {form.discountType === "PERCENT"
                        ? "Percentual (1 a 90)"
                        : "Valor do desconto"}
                    </label>
                    {form.discountType === "PERCENT" ? (
                      <input
                        id="cv-valor"
                        type="number"
                        min={1}
                        max={90}
                        className={fieldCls}
                        value={form.percent}
                        onChange={(e) => set({ percent: e.target.value })}
                      />
                    ) : (
                      <CurrencyInput
                        id="cv-valor"
                        value={form.fixed}
                        onChange={(v) => set({ fixed: v })}
                      />
                    )}
                  </div>
                  <div>
                    <label htmlFor="cv-duracao" className={labelCls}>
                      Duração
                    </label>
                    <select
                      id="cv-duracao"
                      className={fieldCls}
                      value={form.lifetime ? "lifetime" : "months"}
                      onChange={(e) =>
                        set({ lifetime: e.target.value === "lifetime" })
                      }
                    >
                      <option value="months">Por meses</option>
                      <option value="lifetime">
                        Vitalício, enquanto durar o convênio
                      </option>
                    </select>
                  </div>
                  {form.lifetime ? null : (
                    <div>
                      <label htmlFor="cv-meses" className={labelCls}>
                        Meses (24 = 24 mensais ou 2 anuais)
                      </label>
                      <input
                        id="cv-meses"
                        type="number"
                        min={1}
                        max={120}
                        className={fieldCls}
                        value={form.months}
                        onChange={(e) => set({ months: e.target.value })}
                      />
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor="cv-aprovacao" className={labelCls}>
                    Quando o desconto começa
                  </label>
                  <select
                    id="cv-aprovacao"
                    className={fieldCls}
                    value={form.approvalMode}
                    onChange={(e) =>
                      set({
                        approvalMode: e.target
                          .value as ConvenioForm["approvalMode"],
                      })
                    }
                  >
                    <option value="discount_after_approval">
                      Depois que eu conferir e aprovar
                    </option>
                    <option value="auto">Na hora, sem conferência</option>
                  </select>
                </div>
              </RuleBlock>
              {form.on.discount ? (
                <RuleBlock
                  type="plans"
                  label="Limitar o desconto a alguns planos ou ciclos"
                  form={form}
                  onToggle={onToggle}
                >
                  <p className="text-xs text-navy-100/60">
                    Sem nenhum marcado na linha, vale para todos.
                  </p>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {PLANS.map((p) => (
                      <Check
                        key={p}
                        id={`cv-plano-${p}`}
                        label={packageLabels[p] ?? p}
                        checked={form.packages.includes(p)}
                        onChange={(on) =>
                          set({ packages: toggle(form.packages, p, on) })
                        }
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {(
                      [
                        ["monthly", "Mensal"],
                        ["yearly", "Anual"],
                      ] as const
                    ).map(([key, label]) => (
                      <Check
                        key={key}
                        id={`cv-ciclo-${key}`}
                        label={label}
                        checked={form.cycles.includes(key)}
                        onChange={(on) =>
                          set({ cycles: toggle(form.cycles, key, on) })
                        }
                      />
                    ))}
                  </div>
                </RuleBlock>
              ) : null}
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="mb-2 font-medium">
                O que o cliente precisa informar
              </legend>
              <RuleBlock
                type="oab"
                label="Número da OAB (uma adesão por OAB)"
                form={form}
                onToggle={onToggle}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-navy-100/60">
                    Estados aceitos
                  </span>
                  <button
                    type="button"
                    className="text-xs underline"
                    onClick={() =>
                      set({
                        ufs:
                          form.ufs.length === BR_STATES.length
                            ? []
                            : BR_STATES.map((s) => s.uf),
                      })
                    }
                  >
                    {form.ufs.length === BR_STATES.length
                      ? "Limpar"
                      : "Marcar todos"}
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                  {BR_STATES.map((s) => (
                    <Check
                      key={s.uf}
                      id={`cv-uf-${s.uf}`}
                      label={s.uf}
                      checked={form.ufs.includes(s.uf)}
                      onChange={(on) =>
                        set({ ufs: toggle(form.ufs, s.uf, on) })
                      }
                    />
                  ))}
                </div>
              </RuleBlock>
              <RuleBlock
                type="cpf"
                label="CPF (uma adesão por CPF)"
                form={form}
                onToggle={onToggle}
              />
              {!form.on.oab && !form.on.cpf ? (
                <p role="status" className="text-amber-200">
                  Sem OAB nem CPF, qualquer pessoa com o código adere e não há
                  como conferir quem é.
                </p>
              ) : null}
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="cv-inicio" className={labelCls}>
                  Aceita a partir de
                </label>
                <input
                  id="cv-inicio"
                  type="datetime-local"
                  className={fieldCls}
                  value={form.validFrom}
                  onChange={(e) => set({ validFrom: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="cv-fim" className={labelCls}>
                  Aceita até
                </label>
                <input
                  id="cv-fim"
                  type="datetime-local"
                  className={fieldCls}
                  value={form.validUntil}
                  onChange={(e) => set({ validUntil: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="cv-limite" className={labelCls}>
                  Limite de adesões
                </label>
                <input
                  id="cv-limite"
                  type="number"
                  min={1}
                  className={fieldCls}
                  value={form.usageLimit}
                  onChange={(e) => set({ usageLimit: e.target.value })}
                />
              </div>
            </div>
            <p className="text-xs text-navy-100/60">
              Datas no horário de Brasília. Vazio = sem limite.
            </p>
            {formError ? (
              <p role="alert" className="text-orange-200">
                {formError}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
