"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@frontend/components/ui/Badge";
import type { OrganizationRiskDTO } from "@backend/lib/saas-risk/repository";

const LEVEL = {
  high: { label: "Risco alto", variant: "error" },
  medium: { label: "Risco médio", variant: "warning" },
  low: { label: "Risco baixo", variant: "success" },
} as const;

/**
 * Clientes SaaS em risco de cancelar (Feature-021.4). Mostra só médio e alto,
 * com os motivos que a regra do servidor encontrou. Não decide nada: a equipe
 * entra em contato.
 */
export function SaasRiscoLista() {
  const [items, setItems] = useState<OrganizationRiskDTO[] | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/painel/saas/risco", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("api");
        setItems(
          ((await res.json()) as { items: OrganizationRiskDTO[] }).items,
        );
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setErro(true);
      });
    return () => controller.abort();
  }, []);

  const emRisco = items?.filter((i) => i.level !== "low") ?? [];

  return (
    <section aria-labelledby="risco-titulo" className="space-y-3">
      <h2 id="risco-titulo" className="text-lg font-semibold">
        Clientes em risco de cancelar
      </h2>
      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          Não foi possível carregar o risco dos clientes.
        </p>
      )}
      {!erro && items === null && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {items && emRisco.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum cliente em risco agora.
        </p>
      )}
      {emRisco.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {emRisco.map((r) => (
            <li key={r.organizationId} className="space-y-1 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/dashboard/saas/organizacoes/${r.organizationId}`}
                  className="font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                >
                  {r.organizationName}
                </Link>
                <Badge variant={LEVEL[r.level].variant} size="sm">
                  {LEVEL[r.level].label} · {r.score}
                </Badge>
              </div>
              <p className="text-sm text-navy-100/70">
                {r.reasons.join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
