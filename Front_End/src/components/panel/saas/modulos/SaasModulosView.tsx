"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { moduleLabel } from "@backend/lib/saas-catalog/labels";
import {
  projectAdminModules,
  summarizeModules,
  type AdminModuleRow,
  type MarketplaceProductKey,
  type OfferSlice,
} from "@backend/lib/saas-marketplace/catalog";
import type { OfferDraftView } from "@backend/lib/saas-catalog/offer-editing";

const PRODUCTS: { key: MarketplaceProductKey; label: string }[] = [
  { key: "erp_juridico", label: "LegisPro" },
  { key: "leadforge_flow", label: "LeadForge Flow" },
];

const AVAILABILITY_LABEL: Record<AdminModuleRow["availability"], string> = {
  rascunho: "Rascunho",
  teste_interno: "Teste interno",
  publicado: "Publicado",
  incluido: "Incluído no plano",
};

function money(cents: number | null): string {
  if (cents === null) return "Sem preço público";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

function sliceOf(draft: OfferDraftView): OfferSlice {
  return {
    pricingStage: draft.pricing?.stage ?? null,
    packages: {
      free: draft.packages.free.map((item) => ({
        moduleKey: item.moduleKey,
        limits: item.limits,
      })),
      plus: draft.packages.plus.map((item) => ({
        moduleKey: item.moduleKey,
        limits: item.limits,
      })),
      premium: draft.packages.premium.map((item) => ({
        moduleKey: item.moduleKey,
        limits: item.limits,
      })),
    },
    addons: draft.addons,
  };
}

/**
 * Gestão de Módulos. Lê a versão comercial já publicada e o catálogo em
 * rascunho. Não grava preço, não cria assinatura e não mostra custo interno.
 */
export function SaasModulosView() {
  const [productKey, setProductKey] =
    useState<MarketplaceProductKey>("erp_juridico");
  const [rows, setRows] = useState<AdminModuleRow[] | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [status, setStatus] = useState<"ok" | "error" | "forbidden">("ok");
  const [query, setQuery] = useState("");
  const [availability, setAvailability] = useState("todas");

  useEffect(() => {
    const controller = new AbortController();
    setRows(null);
    setStatus("ok");
    (async () => {
      try {
        const res = await fetch(
          `/api/painel/saas/ofertas/${productKey}/atual`,
          {
            signal: controller.signal,
          },
        );
        if (res.status === 401 || res.status === 403) {
          setStatus("forbidden");
          setRows([]);
          return;
        }
        if (!res.ok && res.status !== 404) throw new Error("api");
        const body = res.ok ? ((await res.json()) as OfferDraftView) : null;
        const offer = body ? sliceOf(body) : null;
        setVersion(body?.baseVersionNumber ?? null);
        const names = Object.fromEntries(
          [
            ...(offer?.packages.free ?? []),
            ...(offer?.packages.plus ?? []),
            ...(offer?.packages.premium ?? []),
          ].map((item) => [item.moduleKey, moduleLabel(item.moduleKey)]),
        );
        setRows(projectAdminModules({ productKey, offer, names }));
      } catch (error) {
        if ((error as Error).name !== "AbortError") setStatus("error");
      }
    })();
    return () => controller.abort();
  }, [productKey]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      const matchesTerm =
        term.length === 0 ||
        row.name.toLowerCase().includes(term) ||
        row.key.toLowerCase().includes(term);
      const matchesState =
        availability === "todas" || row.availability === availability;
      return matchesTerm && matchesState;
    });
  }, [rows, query, availability]);

  const indicators = summarizeModules(rows ?? []);

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-navy-100/70">
        Catálogo central dos módulos. O preço público e a cota saem da versão
        comercial já publicada na aba Planos. Um rascunho não pode ser
        contratado. Alterar um preço aqui não existe: a publicação continua
        gerando uma versão nova, e quem já assinou permanece na versão
        contratada.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Indicator label="Cadastrados" value={indicators.total} />
        <Indicator label="Publicados" value={indicators.published} />
        <Indicator label="Rascunhos" value={indicators.drafts} />
        <Indicator label="Teste interno" value={indicators.internalTest} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm text-navy-100/80">
          Produto
          <select
            className="ml-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
            value={productKey}
            onChange={(event) =>
              setProductKey(event.target.value as MarketplaceProductKey)
            }
          >
            {PRODUCTS.map((product) => (
              <option key={product.key} value={product.key}>
                {product.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-navy-100/80">
          Busca
          <input
            className="ml-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nome ou código"
          />
        </label>
        <label className="text-sm text-navy-100/80">
          Disponibilidade
          <select
            className="ml-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
            value={availability}
            onChange={(event) => setAvailability(event.target.value)}
          >
            <option value="todas">Todas</option>
            <option value="publicado">Publicado</option>
            <option value="incluido">Incluído no plano</option>
            <option value="teste_interno">Teste interno</option>
            <option value="rascunho">Rascunho</option>
          </select>
        </label>
        {version !== null ? (
          <span className="text-xs text-navy-100/60">
            Versão comercial vigente: {version}
          </span>
        ) : null}
      </div>

      {status === "forbidden" ? (
        <p role="alert" className="text-sm text-navy-100/80">
          Esta leitura exige o acesso de Master com verificação em duas etapas.
        </p>
      ) : null}
      {status === "error" ? (
        <p role="alert" className="text-sm text-navy-100/80">
          Não foi possível ler a oferta. Os rascunhos locais continuam visíveis
          quando a resposta chega vazia; nesta falha, recarregue a aba.
        </p>
      ) : null}
      {rows === null ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <ul className="space-y-2">
          {visible.map((row) => (
            <li key={row.key}>
              <Card>
                <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
                  <div className="min-w-0">
                    <p className="font-medium text-white">{row.name}</p>
                    <p className="text-xs text-navy-100/60">{row.key}</p>
                    <p className="mt-1 text-sm text-navy-100/80">
                      {row.category}
                      {row.plans.length > 0 ? ` · ${row.plans.join(", ")}` : ""}
                    </p>
                    <p className="text-sm text-navy-100/70">{row.limitLabel}</p>
                  </div>
                  <div className="text-right">
                    <Badge>{AVAILABILITY_LABEL[row.availability]}</Badge>
                    <p className="mt-2 text-sm text-white">
                      {money(row.monthlyCents)}
                    </p>
                    <p className="text-xs text-navy-100/60">
                      Contratação por esta aba desligada
                    </p>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Indicator({ label, value }: { label: string; value: number }) {
  return (
    <Card>
      <CardContent className="py-4">
        <p className="text-xs text-navy-100/60">{label}</p>
        <p className="text-2xl font-semibold text-white">{value}</p>
      </CardContent>
    </Card>
  );
}
