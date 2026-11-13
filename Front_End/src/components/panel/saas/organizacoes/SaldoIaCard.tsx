"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";

interface WalletView {
  balanceCents: number;
  entries: {
    id: string;
    kind: "credit_purchase" | "debit_usage" | "adjustment";
    amountCents: number;
    reason: string | null;
    createdAt: string;
  }[];
}

const KIND: Record<WalletView["entries"][number]["kind"], string> = {
  credit_purchase: "Recarga",
  debit_usage: "Uso",
  adjustment: "Ajuste",
};

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now()}${Math.random().toString(36).slice(2)}0000000000`;
}

/**
 * Saldo de IA da organização (Feature-027.2). O Master vê o saldo e os
 * lançamentos e pode ajustar (crédito de cortesia ou correção), sempre com
 * motivo. O saldo nunca fica negativo.
 */
export function SaldoIaCard({ organizationId }: { organizationId: string }) {
  const [wallet, setWallet] = useState<WalletView | null>(null);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const idem = useRef(newKey());

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/saas/admin/ia/carteiras/${encodeURIComponent(organizationId)}`,
        { cache: "no-store" },
      );
      if (res.ok) setWallet((await res.json()) as WalletView);
    } catch {
      // mantém o último saldo mostrado
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const cents = Math.round(Number(value.replace(",", ".")) * 100);

  async function adjust() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/saas/admin/ia/carteiras/${encodeURIComponent(organizationId)}/ajuste`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idem.current,
          },
          body: JSON.stringify({ amountCents: cents, reason }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMessage(body.error ?? "Não foi possível ajustar o saldo.");
        return;
      }
      idem.current = newKey();
      setValue("");
      setReason("");
      await load();
    } catch {
      setMessage("Não foi possível ajustar o saldo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Saldo de IA</h2>
          <span className="text-lg font-semibold">
            {wallet ? brl(wallet.balanceCents) : "—"}
          </span>
        </div>
        {wallet && wallet.entries.length > 0 ? (
          <ul className="space-y-1 text-xs text-navy-100/70">
            {wallet.entries.slice(0, 5).map((e) => (
              <li key={e.id}>
                {new Date(e.createdAt).toLocaleDateString("pt-BR")} ·{" "}
                {KIND[e.kind]} {brl(e.amountCents)}
                {e.reason ? ` · ${e.reason}` : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-navy-100/60">Nenhum lançamento.</p>
        )}
        <div className="grid gap-2 sm:grid-cols-[8rem_1fr_auto]">
          <input
            aria-label="Valor do ajuste em reais (negativo para retirar)"
            className={fieldCls}
            inputMode="decimal"
            placeholder="R$ (ex.: 50 ou -10)"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <input
            aria-label="Motivo do ajuste"
            className={fieldCls}
            placeholder="Motivo (mínimo 10 caracteres)"
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            type="button"
            disabled={
              busy ||
              !Number.isFinite(cents) ||
              cents === 0 ||
              reason.trim().length < 10
            }
            onClick={() => void adjust()}
          >
            {busy ? "Ajustando…" : "Ajustar"}
          </Button>
        </div>
        {message ? (
          <p role="alert" className="text-xs text-red-300">
            {message}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
