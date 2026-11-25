"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { MARKETPLACE_CATEGORIES } from "@backend/lib/saas-marketplace/validation";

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
}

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
        limits:
          form.metric.trim() && included !== null && Number.isInteger(included)
            ? [{ metric: form.metric.trim(), included, unlimited: false }]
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
        ? "Versão publicada. A contratação continua desligada."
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
      <Card>
        <CardContent className="grid gap-3 py-4 md:grid-cols-2">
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
            className={fieldCls}
            placeholder="Descrição curta"
            value={form.shortDescription}
            onChange={(e) => set("shortDescription", e.target.value)}
          />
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
            onChange={(e) => set("included", e.target.value)}
          />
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
