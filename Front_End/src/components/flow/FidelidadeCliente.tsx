"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { brl, day } from "./billing-client";
import type { CustomerLoyaltyView } from "@backend/lib/saas-loyalty/views";

const MARCO = {
  CONSECUTIVE_MONTHS: "meses pagos em dia, seguidos",
  PAID_RENEWALS: "renovações pagas",
} as const;
const STATUS: Record<string, string> = {
  ELIGIBLE: "Aguardando a carência",
  APPROVED: "Concedido",
  CANCELED: "Cancelado",
  REVERSED: "Revertido (cobrança estornada)",
  EXPIRED: "Expirado",
  REJECTED: "Não concedido",
};

/** O benefício em palavras; o valor vem do programa, não de cálculo da tela. */
function benefit(p: CustomerLoyaltyView["programs"][number]): string {
  if (p.rewardType === "CREDIT_FIXED")
    return `${brl(p.rewardAmount)} de crédito`;
  if (p.rewardType === "CREDIT_PERCENT") {
    return `${(p.rewardAmount / 100).toLocaleString("pt-BR")}% da cobrança como crédito`;
  }
  return `${p.rewardAmount} assento(s) extra(s)`;
}

/**
 * Fidelidade do cliente (Feature-056.3): benefícios disponíveis, quanto falta
 * para o próximo marco e o histórico. Só leitura, só da PRÓPRIA organização. Sem
 * programa ativo, a tela não aparece.
 */
export function FidelidadeCliente({
  product,
}: {
  product: "leadforge_flow" | "erp_juridico";
}) {
  const [view, setView] = useState<CustomerLoyaltyView | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/saas/fidelidade?produto=${product}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: CustomerLoyaltyView | null) => {
        if (
          alive &&
          j &&
          Array.isArray(j.programs) &&
          Array.isArray(j.history)
        ) {
          setView(j);
        }
      })
      .catch(() => {
        // Indisponível não é erro para o cliente: a seção simplesmente não aparece.
      });
    return () => {
      alive = false;
    };
  }, [product]);

  if (!view || (view.programs.length === 0 && view.history.length === 0)) {
    return null;
  }

  return (
    <section aria-labelledby="fidelidade-titulo" className="space-y-3">
      <h2 id="fidelidade-titulo" className="text-lg font-semibold">
        Fidelidade
      </h2>
      {view.balanceCents > 0 ? (
        <p role="status" className="text-sm">
          Crédito disponível: <strong>{brl(view.balanceCents)}</strong>. Ele é
          abatido na sua próxima cobrança.
        </p>
      ) : null}
      {view.programs.map((p) => (
        <Card key={p.id}>
          <CardHeader>
            <h3 className="text-base font-semibold">{p.name}</h3>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>
              A cada {p.milestoneValue} {MARCO[p.milestoneType]}: {benefit(p)}.
            </p>
            <p className="text-muted-foreground">
              Você está em {p.progress}. Faltam {p.remaining} para o próximo
              marco. O benefício é liberado {p.graceDays} dia(s) depois do
              pagamento, se a cobrança continuar paga.
              {p.code ? ` Seu código de fidelidade: ${p.code}.` : ""}
            </p>
          </CardContent>
        </Card>
      ))}
      {view.history.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {view.history.map((h) => (
            <li
              key={h.id}
              className="flex flex-wrap justify-between gap-2 px-3 py-2"
            >
              <span>
                {h.programName} · marco {h.milestoneNumber}
                {h.amountCents ? ` · ${brl(h.amountCents)}` : ""}
              </span>
              <span className="text-muted-foreground">
                {STATUS[h.status] ?? h.status} ·{" "}
                {day(h.approvedAt ?? h.eligibleAt)}
                {h.expiresAt && h.status === "APPROVED"
                  ? ` · vale até ${day(h.expiresAt)}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
