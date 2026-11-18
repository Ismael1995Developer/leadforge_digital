"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import type { CommissionDTO } from "@backend/lib/saas-referral/status";

const brl = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    cents / 100,
  );

const STATUS: Record<
  CommissionDTO["status"],
  { label: string; variant: "default" | "success" | "warning" | "info" }
> = {
  ACCRUED: { label: "Em carência", variant: "info" },
  AVAILABLE: { label: "A pagar", variant: "warning" },
  PAID: { label: "Paga", variant: "success" },
  REVERSED: { label: "Estornada", variant: "default" },
};

const date = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * Comissões de afiliado (Feature-038.2). Nascem na aprovação da indicação; o
 * pagamento acontece FORA do sistema e aqui só se registra (com uma nota).
 */
export function SaasComissoesAfiliados() {
  const [items, setItems] = useState<CommissionDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/indicacoes/comissoes");
      if (!res.ok) throw new Error("api");
      setItems(((await res.json()) as { items: CommissionDTO[] }).items);
      setError(null);
    } catch {
      setError("Não foi possível carregar as comissões.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pay = async (c: CommissionDTO) => {
    const note = window.prompt(
      `Registrar o pagamento de ${brl(c.amountCents)} para ${c.affiliate}.\nNota (ex.: PIX, data):`,
      "",
    );
    if (note === null) return;
    setBusy(c.id);
    try {
      const res = await fetch(
        `/api/painel/saas/indicacoes/comissoes/${c.id}/pagar`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: note.trim() || null }),
        },
      );
      if (!res.ok) throw new Error("api");
      await load();
    } catch {
      setError("Não foi possível registrar o pagamento.");
    } finally {
      setBusy(null);
    }
  };

  const toPay = (items ?? [])
    .filter((c) => c.status === "AVAILABLE")
    .reduce((sum, c) => sum + c.amountCents, 0);

  return (
    <section aria-labelledby="comissoes-titulo" className="space-y-3">
      <h2 id="comissoes-titulo" className="text-lg font-semibold">
        Comissões de afiliados
      </h2>
      <p className="text-sm text-navy-100/70">
        A comissão nasce quando a indicação é aprovada (pagamento confirmado e
        carência vencida). O pagamento é manual: pague fora e registre aqui.
        {items ? ` Total a pagar: ${brl(toPay)}.` : ""}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-orange-200">
          {error}
        </p>
      ) : null}
      {items === null && !error ? (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      ) : null}
      {items && items.length === 0 ? (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhuma comissão ainda.
        </p>
      ) : null}
      {items && items.length > 0 ? (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {items.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {c.affiliate} · {brl(c.amountCents)}{" "}
                  <Badge variant={STATUS[c.status].variant} size="sm">
                    {STATUS[c.status].label}
                  </Badge>
                  {c.needsRecovery ? (
                    <>
                      {" "}
                      <Badge variant="warning" size="sm">
                        Recuperar valor pago
                      </Badge>
                    </>
                  ) : null}
                </p>
                <p className="text-xs text-navy-100/60">
                  {c.monthsCovered > 1
                    ? `Mensalidades ${c.installmentFrom} a ${c.installmentFrom + c.monthsCovered - 1}`
                    : `Mensalidade ${c.installmentFrom}`}{" "}
                  · código {c.code} · liberada em {date(c.availableAt)}
                  {c.paidAt ? ` · paga em ${date(c.paidAt)}` : ""}
                  {c.paymentNote ? ` · ${c.paymentNote}` : ""}
                </p>
              </div>
              {c.status === "AVAILABLE" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy === c.id}
                  onClick={() => pay(c)}
                >
                  Marcar como paga
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
