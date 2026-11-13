"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { AI_TERMS_POINTS } from "@backend/lib/saas-ai/terms-text";

interface TopUpView {
  available: boolean;
  minCents: number;
  maxCents: number;
  wallet: {
    balanceCents: number;
    entries: {
      id: string;
      kind: "credit_purchase" | "debit_usage" | "adjustment";
      amountCents: number;
      createdAt: string;
    }[];
  };
  terms: { version: string; accepted: boolean };
}

const KIND = {
  credit_purchase: "Recarga",
  debit_usage: "Uso",
  adjustment: "Ajuste",
} as const;

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now()}${Math.random().toString(36).slice(2)}0000000000`;
}

function errorText(status: number): string {
  if (status === 403) {
    return "Ative a verificação em duas etapas na sua conta para recarregar.";
  }
  if (status === 409) return "A IA não está disponível no seu plano agora.";
  if (status === 400) return "Confira o valor da recarga.";
  return "Não foi possível abrir a recarga agora. Tente de novo.";
}

/**
 * Saldo de IA do escritório e recarga (Feature-027.3). O saldo não expira;
 * mínimo de R$ 10, conferido no servidor. A recarga abre o pedido e leva à
 * página de pagamento (Pix ou cartão); o crédito entra quando o pagamento é
 * aprovado.
 */
export function SaldoIaCliente({
  productKey,
}: {
  productKey: "leadforge_flow" | "erp_juridico";
}) {
  const [view, setView] = useState<TopUpView | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const key = useRef<{ cents: number; key: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/saas/ia/saldo?productKey=${encodeURIComponent(productKey)}`,
        { cache: "no-store" },
      );
      if (res.ok) setView((await res.json()) as TopUpView);
    } catch {
      // sem saldo carregado, o cartão não aparece
    }
  }, [productKey]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!view || (!view.available && view.wallet.balanceCents === 0)) {
    return null;
  }

  const cents = Math.round(Number(value.replace(",", ".")) * 100);
  const valid =
    Number.isSafeInteger(cents) &&
    cents >= view.minCents &&
    cents <= view.maxCents;

  async function acceptTerms() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/saas/ia/termos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) {
        setMessage(
          res.status === 403
            ? "Só o titular da conta, com verificação em duas etapas, aceita os termos."
            : "Não foi possível registrar o aceite agora.",
        );
        return;
      }
      await load();
    } catch {
      setMessage("Não foi possível registrar o aceite agora.");
    } finally {
      setBusy(false);
    }
  }

  async function recharge() {
    setBusy(true);
    setMessage(null);
    // Mesma chave para o mesmo valor (duplo clique devolve o mesmo pedido).
    if (key.current?.cents !== cents) key.current = { cents, key: newKey() };
    try {
      const res = await fetch("/api/saas/ia/recarga", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key.current.key,
        },
        body: JSON.stringify({ productKey, amountCents: cents }),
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
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Saldo de IA</h3>
        <span className="text-lg font-semibold">
          {brl(view.wallet.balanceCents)}
        </span>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          O uso da IA é descontado deste saldo. O saldo não expira.
        </p>
        {view.wallet.entries.length > 0 ? (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {view.wallet.entries.slice(0, 5).map((e) => (
              <li key={e.id}>
                {new Date(e.createdAt).toLocaleDateString("pt-BR")} ·{" "}
                {KIND[e.kind]} {brl(e.amountCents)}
              </li>
            ))}
          </ul>
        ) : null}
        {view.available && !view.terms.accepted ? (
          <div className="space-y-2 rounded-md border p-3">
            <p className="font-medium">Termos de uso da IA</p>
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              {AI_TERMS_POINTS.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void acceptTerms()}
            >
              Aceitar os termos de IA
            </Button>
          </div>
        ) : null}
        {view.available ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted-foreground">
              Valor da recarga (mínimo {brl(view.minCents)})
              <input
                className="mt-1 block w-40 rounded-md border bg-background px-3 py-2 text-sm"
                inputMode="decimal"
                placeholder="10,00"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            <Button
              type="button"
              disabled={busy || !valid}
              onClick={() => void recharge()}
            >
              {busy ? "Abrindo…" : "Recarregar"}
            </Button>
          </div>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
      </CardContent>
    </Card>
  );
}
