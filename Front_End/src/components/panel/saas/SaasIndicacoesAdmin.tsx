"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import type { AdminReferralDTO } from "@backend/lib/saas-referral/status";

/**
 * Indicações de clientes (Feature-021.6). Os afiliados têm aba própria
 * (Crescimento › Afiliação, Feature-047.3).
 */
export function SaasIndicacoesAdmin() {
  const [items, setItems] = useState<AdminReferralDTO[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/indicacoes");
      if (!res.ok) throw new Error("api");
      // Feature-047.3: afiliados saíram para a aba Afiliação.
      setItems(
        ((await res.json()) as { items: AdminReferralDTO[] }).items.filter(
          (i) => i.kind === "REFERRAL",
        ),
      );
      setErro(null);
    } catch {
      setErro("Não foi possível carregar as indicações.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const alternar = async (i: AdminReferralDTO) => {
    try {
      const res = await fetch(`/api/painel/saas/indicacoes/${i.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !i.active }),
      });
      if (!res.ok) throw new Error("api");
      await carregar();
    } catch {
      setErro("Não foi possível alterar o código.");
    }
  };

  return (
    <section aria-labelledby="indic-titulo" className="space-y-4">
      <h2 id="indic-titulo" className="text-lg font-semibold">
        Indicações de clientes
      </h2>
      <p className="text-sm text-navy-100/70">
        Cliente indicando cliente. Afiliados (campanhas, links e comissões)
        ficam na aba Afiliação.
      </p>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}
      {items === null && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {items && items.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum código ainda. Os dos clientes aparecem quando eles abrem a tela
          de Indicações.
        </p>
      )}
      {items && items.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {items.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {i.label}{" "}
                  <Badge
                    variant={i.kind === "AFFILIATE" ? "info" : "default"}
                    size="sm"
                  >
                    {i.kind === "AFFILIATE" ? "Afiliado" : "Cliente"}
                  </Badge>{" "}
                  {!i.active && (
                    <Badge variant="warning" size="sm">
                      Desativado
                    </Badge>
                  )}
                </p>
                <p className="text-xs text-navy-100/60">
                  Código {i.code} · {i.clicks30d} acesso(s) em 30 dias ·{" "}
                  {i.referred} indicado(s) · {i.eligible} em carência ·{" "}
                  {i.converted} aprovado(s)
                  {i.canceled > 0 ? ` · ${i.canceled} cancelado(s)` : ""}
                  {i.rejected > 0 ? ` · ${i.rejected} recusado(s)` : ""}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => alternar(i)}
              >
                {i.active ? "Desativar" : "Ativar"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
