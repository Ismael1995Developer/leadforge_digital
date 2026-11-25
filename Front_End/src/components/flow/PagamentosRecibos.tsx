"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { brl, day } from "./billing-client";
import type { ReceiptListItem } from "@backend/lib/saas-billing/receipt-access";

const STATUS_LABEL: Record<ReceiptListItem["status"]["kind"], string> = {
  paid: "Pago",
  partially_refunded: "Estornado em parte",
  refunded: "Estornado",
  charged_back: "Contestado",
};

/**
 * Pagamentos e recibos (Feature-060.4): os pagamentos confirmados da PRÓPRIA
 * organização e o recibo em PDF de cada um. É o destino do link do e-mail
 * "Pagamento confirmado" (`#pagamentos`). O recibo é comercial; não substitui a
 * nota fiscal. Valores, datas e situação vêm do servidor.
 */
export function PagamentosRecibos({
  product,
}: {
  product: "leadforge_flow" | "erp_juridico";
}) {
  const [items, setItems] = useState<ReceiptListItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/saas/recibos?produto=${product}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { items?: ReceiptListItem[] } | null) => {
        if (!alive) return;
        if (j && Array.isArray(j.items)) setItems(j.items);
        else setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [product]);

  return (
    <section
      id="pagamentos"
      aria-labelledby="pagamentos-titulo"
      className="space-y-3"
    >
      <h2 id="pagamentos-titulo" className="text-lg font-semibold">
        Pagamentos e recibos
      </h2>
      {failed ? (
        <p role="alert" className="text-sm">
          Não foi possível carregar seus pagamentos agora. Atualize a página em
          instantes.
        </p>
      ) : items === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          Carregando seus pagamentos…
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhum pagamento confirmado ainda. Quando houver, o recibo aparece
          aqui.
        </p>
      ) : (
        <Card>
          <CardHeader>
            <p className="text-sm text-muted-foreground">
              O recibo comprova o pagamento da assinatura. Não é nota fiscal.
            </p>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {items.map((item) => (
                <li
                  key={item.chargeId}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="space-y-0.5">
                    <p className="font-medium">
                      {item.planLabel} ·{" "}
                      {item.cycle === "yearly" ? "anual" : "mensal"}
                    </p>
                    <p className="text-muted-foreground">
                      Pago em {day(item.paidAt)} · período de{" "}
                      {day(item.periodStart)} a {day(item.periodEnd)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-medium">{brl(item.amountCents)}</span>
                    <Badge
                      variant={
                        item.status.kind === "paid" ? "success" : "warning"
                      }
                    >
                      {STATUS_LABEL[item.status.kind]}
                    </Badge>
                    <a
                      href={`/api/saas/recibos/${item.chargeId}/pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary underline underline-offset-2"
                      aria-label={`Baixar recibo do pagamento de ${day(item.paidAt)}`}
                    >
                      Baixar recibo
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
