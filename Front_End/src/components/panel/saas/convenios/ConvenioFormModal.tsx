"use client";

import { useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Modal } from "@frontend/components/panel/Modal";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { Button } from "@frontend/components/ui/Button";
import { BR_STATES } from "@backend/lib/prospect/scrape/br-locations";
import type {
  AdminAgreementDTO,
  AdminAgreementList,
} from "@backend/lib/saas-agreements/admin";
import {
  AGREEMENT_CATEGORIES,
  AGREEMENT_COVERAGES,
  CATEGORY_LABEL,
  COVERAGE_LABEL,
} from "@backend/lib/saas-agreements/profile";
import type { AgreementRuleType } from "@backend/lib/saas-agreements/rules";
import { maskCnpj } from "@backend/lib/shared/masks";
import { CONVENIOS_URL, fieldCls, labelCls, send, trialWarning } from "./api";
import {
  bodyFromForm,
  EMPTY_FORM,
  formFromAgreement,
  type ConvenioForm,
} from "./convenio-form";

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

/** Dados da instituição: ficam só no painel, o cliente não vê. */
function PartnerFields({
  profile,
  onChange,
}: {
  profile: ConvenioForm["profile"];
  onChange: (patch: Partial<ConvenioForm["profile"]>) => void;
}) {
  const text = (
    key: keyof ConvenioForm["profile"],
    label: string,
    max: number,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <div>
      <label htmlFor={`cv-${key}`} className={labelCls}>
        {label}
      </label>
      <input
        id={`cv-${key}`}
        className={fieldCls}
        maxLength={max}
        autoComplete="off"
        value={profile[key]}
        onChange={(e) => onChange({ [key]: e.target.value })}
        {...extra}
      />
    </div>
  );
  const select = (
    key: "category" | "coverage",
    label: string,
    options: readonly (readonly [string, string])[],
  ) => (
    <div>
      <label htmlFor={`cv-${key}`} className={labelCls}>
        {label}
      </label>
      <select
        id={`cv-${key}`}
        className={fieldCls}
        value={profile[key]}
        onChange={(e) => onChange({ [key]: e.target.value })}
      >
        <option value="">Não informada</option>
        {options.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 font-medium">Dados da instituição</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {select(
          "category",
          "Categoria",
          AGREEMENT_CATEGORIES.map((c) => [c, CATEGORY_LABEL[c]] as const),
        )}
        {select(
          "coverage",
          "Abrangência",
          AGREEMENT_COVERAGES.map((c) => [c, COVERAGE_LABEL[c]] as const),
        )}
        {text("cnpj", "CNPJ (se houver)", 18, {
          inputMode: "numeric",
          onChange: (e) => onChange({ cnpj: maskCnpj(e.target.value) }),
        })}
        {text("website", "Site", 200, {
          type: "url",
          placeholder: "https://",
        })}
        {text("contactName", "Responsável", 120)}
        {text("contactEmail", "E-mail do responsável", 160, { type: "email" })}
        {text("contactPhone", "Telefone do responsável", 30, { type: "tel" })}
      </div>
      <div>
        <label htmlFor="cv-notas" className={labelCls}>
          Observações internas
        </label>
        <textarea
          id="cv-notas"
          className={fieldCls}
          rows={3}
          maxLength={2000}
          value={profile.internalNotes}
          onChange={(e) => onChange({ internalNotes: e.target.value })}
        />
      </div>
    </fieldset>
  );
}

/**
 * Criar ou editar um convênio (Feature-078/079). As regras são montadas em
 * blocos; combinação nova não pede programação. Editar vale só para novas
 * adesões: cada cliente guarda as condições de quando aderiu.
 */
export function ConvenioFormModal({
  row,
  trial,
  onClose,
  onSaved,
}: {
  /** `null` = convênio novo. */
  row: AdminAgreementDTO | null;
  trial: AdminAgreementList["trial"] | undefined;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const packageLabels = usePackageLabels() as Record<string, string>;
  const [form, setForm] = useState<ConvenioForm>(() =>
    row ? formFromAgreement(row) : EMPTY_FORM,
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const set = (patch: Partial<ConvenioForm>) =>
    setForm((f) => ({ ...f, ...patch }));
  const onToggle = (type: AgreementRuleType, on: boolean) =>
    setForm((f) => ({ ...f, on: { ...f.on, [type]: on } }));
  const daysWarning = trialWarning(trial, Number(form.trialDays));

  async function save() {
    setSaving(true);
    setFormError(null);
    const res = await send(
      row ? `${CONVENIOS_URL}/${row.id}` : CONVENIOS_URL,
      row ? "PATCH" : "POST",
      bodyFromForm(form, !row),
    );
    setSaving(false);
    if ("error" in res) setFormError(res.error);
    else onSaved(row ? "Convênio atualizado." : "Convênio criado.");
  }

  return (
    <Modal
      title={row ? `Editar ${form.code}` : "Novo convênio"}
      onClose={() => (saving ? undefined : onClose())}
      contentClassName="max-w-2xl"
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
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
        {row ? (
          <p className="rounded-lg border border-white/10 bg-white/5 p-3 text-navy-100/80">
            A mudança vale só para novas adesões. Quem já aderiu mantém as
            condições de quando entrou.
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="cv-nome" className={labelCls}>
              Nome da instituição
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
              disabled={row !== null}
              value={form.code}
              onChange={(e) => set({ code: e.target.value.toUpperCase() })}
            />
          </div>
        </div>

        {!row ? (
          <Check
            id="cv-negociacao"
            label="Ainda em negociação (não aceita adesões até você ativar)"
            checked={form.negotiating}
            onChange={(negotiating) => set({ negotiating })}
          />
        ) : null}
        <PartnerFields
          profile={form.profile}
          onChange={(patch) =>
            setForm((f) => ({ ...f, profile: { ...f.profile, ...patch } }))
          }
        />

        <fieldset className="space-y-3">
          <legend className="mb-2 font-medium">O que o cliente ganha</legend>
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
            {daysWarning ? (
              <p role="status" className="text-amber-200">
                {daysWarning}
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
              <span className="text-xs text-navy-100/60">Estados aceitos</span>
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
                  onChange={(on) => set({ ufs: toggle(form.ufs, s.uf, on) })}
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
          <RuleBlock
            type="audience"
            label="Só clientes novos (nunca pagaram o LegisPro)"
            form={form}
            onToggle={onToggle}
          />
          {!form.on.oab && !form.on.cpf ? (
            <p role="status" className="text-amber-200">
              Sem OAB nem CPF, qualquer pessoa com o código adere e não há como
              conferir quem é.
            </p>
          ) : null}
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="cv-inicio" className={labelCls}>
              Início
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
              Vencimento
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
          Datas no horário de Brasília. Vazio = sem limite. Depois do vencimento
          ninguém novo adere; quem já aderiu mantém o desconto.
        </p>
        {formError ? (
          <p role="alert" className="text-orange-200">
            {formError}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
