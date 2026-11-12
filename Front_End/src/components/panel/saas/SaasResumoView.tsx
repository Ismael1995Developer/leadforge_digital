"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import type { SaasAdminOverview } from "@backend/lib/saas-catalog/admin-overview";

const PRODUCT_LABEL: Record<string, string> = {
  leadforge_flow: "LeadForge Flow",
  erp_juridico: "ERP Jurídico",
};

/** O cadastro Free só abre com a chave do servidor E uma versão liberada. */
export function signupState(
  overview: SaasAdminOverview["signup"],
  productKey: string,
): "aberto" | "fechado" | "servidor-desligado" {
  const product = overview.products.find((p) => p.productKey === productKey);
  if (!product?.released) return "fechado";
  return overview.serverEnabled ? "aberto" : "servidor-desligado";
}

const SIGNUP_TEXT = {
  aberto: { label: "Cadastro Free aberto", variant: "success" },
  fechado: { label: "Cadastro Free fechado", variant: "default" },
  "servidor-desligado": {
    label: "Liberado, mas desligado no servidor",
    variant: "warning",
  },
} as const;

/**
 * Visão geral da Gestão SaaS. `compact` é o cartão do dashboard: mesmos dados,
 * sem o bloco do cadastro, com link para a área completa.
 */
export function SaasResumoView({ compact = false }: { compact?: boolean }) {
  const [data, setData] = useState<SaasAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    setForbidden(false);
    (async () => {
      try {
        const res = await fetch("/api/painel/saas/resumo", {
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          setForbidden(true);
          return;
        }
        if (!res.ok) throw new Error("api");
        setData((await res.json()) as SaasAdminOverview);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reload]);

  if (loading) {
    return (
      <div aria-busy="true" aria-live="polite" className="space-y-3">
        <Skeleton className="h-24 w-full bg-white/10" />
        <span className="sr-only">Carregando resumo do SaaS</span>
      </div>
    );
  }
  if (forbidden) {
    return (
      <p role="alert" className="text-sm text-orange-200">
        Sua sessão não tem acesso a este resumo.
      </p>
    );
  }
  if (error || !data) {
    return (
      <div role="alert" className="space-y-3">
        <p className="text-sm text-orange-200">
          Não foi possível carregar o resumo.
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
    );
  }

  const { organizations, byStage, atRisk, signup } = data;
  const empty = organizations.total === 0;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Organizações" value={organizations.total} />
        <Stat label="Novas em 30 dias" value={organizations.last30Days} />
        <Stat
          label="Em risco"
          value={atRisk}
          hint="cobrança atrasada, só leitura ou suspensa"
          alert={atRisk > 0}
        />
        <Stat
          label="Chamados em aberto"
          value={data.openSupportRequests}
          hint="abertos pelos clientes"
          alert={data.openSupportRequests > 0}
        />
      </div>

      {empty ? (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhuma organização ainda. Elas aparecem aqui quando o cadastro Free
          for aberto e o primeiro cliente entrar.
        </p>
      ) : (
        <Card className="border-white/10 bg-white/5">
          <CardContent className="p-4">
            <h2 className="mb-3 text-sm font-semibold">Por etapa</h2>
            <ul className="grid gap-2 sm:grid-cols-3">
              {byStage.map((stage) => (
                <li
                  key={stage.slug}
                  className="flex items-center justify-between rounded-md border border-white/10 px-3 py-2 text-sm"
                >
                  <span>{stage.label}</span>
                  <span className="font-semibold tabular-nums">
                    {stage.count}
                  </span>
                </li>
              ))}
            </ul>
            {organizations.withoutDeal > 0 ? (
              <p className="mt-3 text-xs text-navy-100/60">
                {organizations.withoutDeal} organização(ões) ainda sem negócio
                no CRM; a projeção atualiza de hora em hora.
              </p>
            ) : null}
          </CardContent>
        </Card>
      )}

      {compact ? (
        <Link
          href="/dashboard/saas/visao-geral"
          className="inline-flex text-sm font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
        >
          Abrir Gestão SaaS
        </Link>
      ) : (
        <Card className="border-white/10 bg-white/5">
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-semibold">Cadastro Free</h2>
            <ul className="space-y-2">
              {signup.products.map((p) => {
                const state = SIGNUP_TEXT[signupState(signup, p.productKey)];
                return (
                  <li
                    key={p.productKey}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <span>{PRODUCT_LABEL[p.productKey] ?? p.productKey}</span>
                    <Badge variant={state.variant}>{state.label}</Badge>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  alert = false,
}: {
  label: string;
  value: number;
  hint?: string;
  alert?: boolean;
}) {
  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="p-4">
        <p className="text-xs text-navy-100/70">{label}</p>
        <p
          className={`text-2xl font-semibold tabular-nums ${alert ? "text-amber-300" : ""}`}
        >
          {value}
        </p>
        {hint ? <p className="text-xs text-navy-100/60">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}
