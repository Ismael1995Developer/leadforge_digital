"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { MARKETPLACE_CATEGORIES } from "@backend/lib/saas-marketplace/validation";

interface AdminAudit {
  action: string;
  reason: string;
  createdAt: string;
}

interface AdminModule {
  moduleKey: string;
  commercialName: string;
  category: string;
  availability: string;
  versionNumber: number;
  versionStatus: "draft" | "published";
  monthlyCents: number | null;
  priceStage: string;
  publishedVersionNumber: number | null;
  audits?: AdminAudit[];
}

const FORM_TABS = [
  ["geral", "Geral"],
  ["disponibilidade", "Disponibilidade"],
  ["preco", "Preço e cobrança"],
  ["limites", "Uso e limites"],
  ["dependencias", "Dependências"],
  ["licenca", "Licenciamento"],
  ["teste", "Teste"],
  ["custos", "Custos internos"],
  ["auditoria", "Auditoria"],
] as const;

type FormTab = (typeof FORM_TABS)[number][0];

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white";

const EMPTY = {
  commercialName: "",
  moduleKey: "",
  slug: "",
  category: MARKETPLACE_CATEGORIES[0] as string,
  shortDescription: "",
  availability: "draft",
  monthlyReais: "",
  priceStage: "draft",
  metric: "",
  included: "",
  unlimited: false,
  reason: "",
};

function cents(value: string): number | null {
  const trimmed = value.trim().replace(",", ".");
  if (!trimmed) return null;
  const amount = Number(trimmed);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100);
}

/** Cadastro da ficha. Publicar congela a versão; não cobra e não muda plano. */
export function SaasModuloCadastro() {
  const [items, setItems] = useState<AdminModule[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [tab, setTab] = useState<FormTab>("geral");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/painel/saas/modulos?produto=erp_juridico");
    if (!res.ok) {
      setItems([]);
      setMessage("Não foi possível ler o cadastro de módulos.");
      return;
    }
    const body = (await res.json()) as { items: AdminModule[] };
    setItems(body.items);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  function set<K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(publish: boolean) {
    setSaving(true);
    setMessage(null);
    const monthlyCents = cents(form.monthlyReais);
    const included = form.included.trim() === "" ? null : Number(form.included);
    const hasLimit =
      form.metric.trim().length > 0 &&
      (form.unlimited || (included !== null && Number.isInteger(included)));
    const res = await fetch("/api/painel/saas/modulos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productKey: "erp_juridico",
        moduleKey: form.moduleKey.trim(),
        slug: form.slug.trim(),
        commercialName: form.commercialName.trim(),
        shortDescription: form.shortDescription.trim(),
        category: form.category,
        availability: form.availability,
        visible: false,
        monthlyCents,
        yearlyCents: null,
        priceStage: form.priceStage,
        limits: hasLimit
          ? [
              {
                metric: form.metric.trim(),
                included: form.unlimited ? 0 : Number(form.included),
                unlimited: form.unlimited,
              },
            ]
          : [],
        reason: form.reason.trim(),
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      setMessage(body?.error ?? "Não foi possível salvar o rascunho.");
      setSaving(false);
      return;
    }
    if (publish) {
      const published = await fetch("/api/painel/saas/modulos/publicar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productKey: "erp_juridico",
          moduleKey: form.moduleKey.trim(),
          reason: form.reason.trim(),
        }),
      });
      if (!published.ok) {
        const body = (await published.json().catch(() => null)) as {
          error?: string;
        } | null;
        setMessage(
          body?.error ?? "O rascunho foi salvo, mas a publicação falhou.",
        );
        setSaving(false);
        await load();
        return;
      }
    }
    setMessage(
      publish
        ? "Versão publicada. O checkout existente só abre para módulo que já tem caminho de cobrança."
        : "Rascunho salvo.",
    );
    setSaving(false);
    await load();
  }

  async function seed() {
    setSaving(true);
    setMessage(null);
    const res = await fetch("/api/painel/saas/modulos/rascunhos-iniciais", {
      method: "POST",
    });
    setSaving(false);
    if (!res.ok) {
      setMessage("Não foi possível gravar os rascunhos iniciais.");
      return;
    }
    const body = (await res.json()) as { created: number };
    setMessage(
      `${body.created} rascunho(s) novo(s). Nenhum ficou contratável.`,
    );
    await load();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-sm text-navy-100/70">
          Cadastre a ficha do módulo. Publicar cria uma versão comercial
          imutável. O preço do plano e as assinaturas atuais não são alterados,
          e esta tela não cobra.
        </p>
        <Button type="button" disabled={saving} onClick={() => void seed()}>
          Gravar rascunhos iniciais
        </Button>
      </div>
      <div className="flex gap-2 overflow-x-auto" role="tablist">
        {FORM_TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${
              tab === id
                ? "bg-white text-navy-950"
                : "bg-white/10 text-navy-100"
            }`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <Card>
        <CardContent className="grid gap-3 py-4 md:grid-cols-2">
          {tab === "geral" ? (
            <>
              <input
                className={fieldCls}
                placeholder="Nome comercial"
                value={form.commercialName}
                onChange={(e) => set("commercialName", e.target.value)}
              />
              <input
                className={fieldCls}
                placeholder="Código interno (legal.calculator)"
                value={form.moduleKey}
                onChange={(e) => set("moduleKey", e.target.value)}
              />
              <input
                className={fieldCls}
                placeholder="Slug (calculadora-juridica)"
                value={form.slug}
                onChange={(e) => set("slug", e.target.value)}
              />
              <select
                className={fieldCls}
                value={form.category}
                onChange={(e) => set("category", e.target.value)}
              >
                {MARKETPLACE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
              <input
                className={`${fieldCls} md:col-span-2`}
                placeholder="Descrição curta"
                value={form.shortDescription}
                onChange={(e) => set("shortDescription", e.target.value)}
              />
            </>
          ) : null}
          {tab === "disponibilidade" ? (
            <select
              className={fieldCls}
              value={form.availability}
              onChange={(e) => set("availability", e.target.value)}
            >
              <option value="draft">Rascunho</option>
              <option value="in_development">Em desenvolvimento</option>
              <option value="coming_soon">Em breve</option>
              <option value="published">Publicado</option>
              <option value="temporarily_unavailable">Indisponível</option>
              <option value="discontinued">Descontinuado</option>
              <option value="archived">Arquivado</option>
            </select>
          ) : null}
          {tab === "preco" ? (
            <>
              <input
                className={fieldCls}
                placeholder="Preço mensal em reais (vazio = sem preço)"
                value={form.monthlyReais}
                onChange={(e) => set("monthlyReais", e.target.value)}
              />
              <select
                className={fieldCls}
                value={form.priceStage}
                onChange={(e) => set("priceStage", e.target.value)}
              >
                <option value="draft">Preço em rascunho</option>
                <option value="internal_test">
                  Teste interno (não vai ao cliente)
                </option>
                <option value="approved">Preço aprovado para exibição</option>
              </select>
              <p className="text-sm text-navy-100/70 md:col-span-2">
                Preço de teste não entra na ficha pública. Publicar esta versão
                não altera o preço dos planos nem das assinaturas atuais.
              </p>
            </>
          ) : null}
          {tab === "limites" ? (
            <>
              <input
                className={fieldCls}
                placeholder="Métrica (calculations)"
                value={form.metric}
                onChange={(e) => set("metric", e.target.value)}
              />
              <input
                className={fieldCls}
                placeholder="Quantidade incluída (0 não é ilimitado)"
                value={form.included}
                disabled={form.unlimited}
                onChange={(e) => set("included", e.target.value)}
              />
              <label className="flex items-center gap-2 text-sm text-navy-100 md:col-span-2">
                <input
                  type="checkbox"
                  checked={form.unlimited}
                  onChange={(e) => set("unlimited", e.target.checked)}
                />
                Ilimitado neste ciclo. Sem esta marca, zero significa não
                incluído.
              </label>
            </>
          ) : null}
          {tab === "dependencias" ? (
            <p className="text-sm text-navy-100/70 md:col-span-2">
              Dependência entre módulos não cria outro catálogo. O que o plano
              já inclui continua na oferta publicada.
            </p>
          ) : null}
          {tab === "licenca" ? (
            <p className="text-sm text-navy-100/70 md:col-span-2">
              A liberação fica na assinatura e nos complementos que o checkout
              já confirma. Esta ficha não ativa um módulo pago.
            </p>
          ) : null}
          {tab === "teste" ? (
            <p className="text-sm text-navy-100/70 md:col-span-2">
              Período de teste não abre uma segunda assinatura por esta tela.
              Quem for experimentar usa o fluxo de contratação já existente.
            </p>
          ) : null}
          {tab === "custos" ? (
            <p className="text-sm text-navy-100/70 md:col-span-2">
              Custo e margem não são gravados aqui e não saem na API do cliente.
            </p>
          ) : null}
          {tab === "auditoria" ? (
            <ul className="space-y-2 md:col-span-2">
              {(items ?? []).flatMap((item) =>
                (item.audits ?? []).map((audit) => (
                  <li
                    key={`${item.moduleKey}-${audit.createdAt}`}
                    className="text-sm text-navy-100/80"
                  >
                    {item.commercialName}: {audit.action} — {audit.reason}
                  </li>
                )),
              )}
              {(items ?? []).every(
                (item) => (item.audits ?? []).length === 0,
              ) ? (
                <li className="text-sm text-navy-100/70">
                  Nenhuma alteração gravada ainda.
                </li>
              ) : null}
            </ul>
          ) : null}
          <input
            className={`${fieldCls} md:col-span-2`}
            placeholder="Justificativa da alteração"
            value={form.reason}
            onChange={(e) => set("reason", e.target.value)}
          />
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <Button
              type="button"
              disabled={saving}
              onClick={() => void save(false)}
            >
              Salvar rascunho
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void save(true)}
            >
              Publicar versão
            </Button>
          </div>
          {message ? (
            <p className="text-sm text-navy-100/80 md:col-span-2">{message}</p>
          ) : null}
        </CardContent>
      </Card>
      <ul className="space-y-2">
        {(items ?? []).map((item) => (
          <li
            key={item.moduleKey}
            className="flex flex-wrap justify-between gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm"
          >
            <span className="text-white">{item.commercialName}</span>
            <span className="text-navy-100/70">
              {item.moduleKey} · v{item.versionNumber} {item.versionStatus} ·{" "}
              {item.availability}
              {item.publishedVersionNumber
                ? ` · publicada v${item.publishedVersionNumber}`
                : ""}
              {item.priceStage === "internal_test"
                ? " · preço de teste oculto no cliente"
                : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
