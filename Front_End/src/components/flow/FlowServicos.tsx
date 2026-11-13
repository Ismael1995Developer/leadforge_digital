"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import type { PublicOfferService } from "@backend/lib/saas-catalog/public-offer";

interface OrderView {
  id: string;
  serviceKey: string;
  label: string;
  amountCents: number;
  status: "open" | "paid" | "cancelled";
  paidAt: string | null;
}

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now()}${Math.random().toString(36).slice(2)}0000000000`;
}

function errorText(status: number): string {
  if (status === 403) {
    return "Ative a verificação em duas etapas na sua conta para contratar.";
  }
  if (status === 409) {
    return "Este serviço não está disponível no seu plano agora.";
  }
  return "Não foi possível abrir o pedido agora. Tente de novo.";
}

/**
 * Serviços de cobrança única (Feature-029.4): implantação assistida,
 * treinamento… O cliente abre o pedido (valor do servidor) e paga à vista na
 * página do pedido, por Pix ou cartão. Pedido aberto vira "Pagar".
 */
export function FlowServicos({
  productKey,
  packageCode,
  services,
}: {
  productKey: string;
  packageCode: string;
  services: PublicOfferService[];
}) {
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const keys = useRef<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/saas/servicos", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { orders?: OrderView[] };
      setOrders(body.orders ?? []);
    } catch {
      // sem a lista, os botões continuam: o servidor devolve o pedido aberto
    }
  }, []);

  const available = services.filter((s) =>
    (s.packages as string[]).includes(packageCode),
  );
  const hasAvailable = available.length > 0;

  useEffect(() => {
    if (hasAvailable) void load();
  }, [hasAvailable, load]);

  if (!hasAvailable) return null;

  async function contract(service: PublicOfferService) {
    setBusy(service.key);
    setMessage(null);
    keys.current[service.key] ??= newKey();
    try {
      const res = await fetch("/api/saas/servicos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keys.current[service.key]!,
        },
        body: JSON.stringify({ productKey, serviceKey: service.key }),
      });
      const body = (await res.json().catch(() => null)) as {
        order?: { id: string };
      } | null;
      if (!res.ok || !body?.order?.id) {
        setMessage(errorText(res.status));
        return;
      }
      window.location.assign(`/flow/servico/${body.order.id}`);
    } catch {
      setMessage(errorText(0));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="servicos-cliente" className="space-y-3">
      <h3 id="servicos-cliente" className="text-base font-semibold">
        Serviços
      </h3>
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
      <ul className="grid gap-4 md:grid-cols-2">
        {available.map((service) => {
          const open = orders.find(
            (o) => o.serviceKey === service.key && o.status === "open",
          );
          const paid = orders.find(
            (o) => o.serviceKey === service.key && o.status === "paid",
          );
          return (
            <li key={service.key}>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">{service.label}</h4>
                  {paid ? <Badge variant="success">Pago</Badge> : null}
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p className="text-lg font-semibold">
                    {brl(service.amountCents)}{" "}
                    <span className="text-xs font-normal">pagamento único</span>
                  </p>
                  {open ? (
                    <Button
                      type="button"
                      onClick={() =>
                        window.location.assign(`/flow/servico/${open.id}`)
                      }
                    >
                      Pagar {service.label}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void contract(service)}
                    >
                      {busy === service.key
                        ? "Abrindo…"
                        : `Contratar ${service.label}`}
                    </Button>
                  )}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
