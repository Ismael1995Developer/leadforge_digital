"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import type { SaasLedgerSummary } from "@backend/lib/saas-metrics/ledger";
import type { RefundRow } from "@backend/lib/saas-billing/refunds";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

const STATUS: Record<
  RefundRow["status"],
  {
    label: string;
    variant: "warning" | "info" | "success" | "error" | "default";
  }
> = {
  requested: { label: "Aguardando decisão", variant: "warning" },
  approved: { label: "Aprovado, falta executar", variant: "info" },
  executing: { label: "Executando", variant: "info" },
  confirmed: { label: "Estornado", variant: "success" },
  failed: { label: "Falhou: tente executar de novo", variant: "error" },
  denied: { label: "Negado", variant: "default" },
};

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

type Action =
  | { kind: "decide"; row: RefundRow; decision: "approve" | "deny" }
  | { kind: "execute"; row: RefundRow };

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "alert";
}) {
  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="p-4">
        <p className="text-xs text-navy-100/70">{label}</p>
        <p
          className={`text-xl font-semibold tabular-nums ${tone === "alert" ? "text-amber-300" : ""}`}
        >
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Cobranças reais (Mercado Pago) e pedidos de estorno (Feature-022.7/022.9).
 * Só Master. O valor aparece como "teste" enquanto a cobrança está em
 * `sandbox`. Decidir e executar pedem confirmação que nomeia a organização e o
 * valor; o servidor é quem confirma o estorno no provedor.
 */
export function SaasCobrancasSection() {
  const [ledger, setLedger] = useState<SaasLedgerSummary | null>(null);
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [reload, setReload] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState("loading");
    (async () => {
      try {
        const [l, r] = await Promise.all([
          fetch("/api/painel/saas/financeiro/cobrancas", {
            signal: controller.signal,
          }),
          fetch("/api/painel/saas/reembolsos", { signal: controller.signal }),
        ]);
        if (!l.ok || !r.ok) throw new Error("api");
        setLedger((await l.json()) as SaasLedgerSummary);
        setRefunds(((await r.json()) as { refunds: RefundRow[] }).refunds);
        setState("ready");
      } catch (e) {
        if ((e as Error).name !== "AbortError") setState("error");
      }
    })();
    return () => controller.abort();
  }, [reload]);

  const close = useCallback(() => {
    setAction(null);
    setNote("");
    setError(null);
  }, []);

  async function confirm() {
    if (!action) return;
    setBusy(true);
    setError(null);
    try {
      const base = "/api/painel/saas/reembolsos/" + action.row.id;
      const res =
        action.kind === "decide"
          ? await fetch(base + "/decidir", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                decision: action.decision,
                note: note.trim(),
              }),
            })
          : await fetch(base + "/executar", { method: "POST" });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        outcome?: string;
        message?: string;
      } | null;
      if (res.ok && body?.ok !== false) {
        setDone(
          action.kind === "execute"
            ? "Estorno confirmado no Mercado Pago."
            : action.decision === "approve"
              ? "Pedido aprovado. Falta executar o estorno."
              : "Pedido negado.",
        );
        close();
        setReload((n) => n + 1);
        return;
      }
      setError(
        action.kind === "execute" && body?.outcome === "failed"
          ? "O Mercado Pago não concluiu o estorno. Nada foi cobrado em dobro; tente executar de novo."
          : res.status === 409 || res.status === 400
            ? (body?.message ?? "A operação não é permitida neste estado.")
            : "Não foi possível concluir agora. Tente de novo.",
      );
      setReload((n) => n + 1);
    } catch {
      setError("Não foi possível concluir agora. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") {
    return (
      <div aria-busy="true" aria-live="polite">
        <Skeleton className="h-24 w-full bg-white/10" />
        <span className="sr-only">Carregando cobranças e estornos</span>
      </div>
    );
  }
  if (state === "error" || !ledger) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-orange-200">
          Não foi possível carregar as cobranças e os estornos.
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

  const test = ledger.mode !== "off";
  return (
    <section aria-labelledby="cobrancas-titulo" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="cobrancas-titulo" className="text-base font-semibold">
          Cobranças reais e estornos
        </h2>
        {ledger.mode === "sandbox" ? (
          <Badge variant="warning" size="sm">
            Teste (sandbox)
          </Badge>
        ) : null}
        {ledger.mode === "off" ? (
          <Badge variant="default" size="sm">
            Cobrança desligada
          </Badge>
        ) : null}
      </div>
      <p className="max-w-3xl text-sm text-navy-100/70">
        Dinheiro que passou pelo Mercado Pago nos últimos {ledger.windowDays}{" "}
        dias, separado do financeiro da agência.
        {test ? " Valores de teste, sem dinheiro de verdade." : ""} A nota
        fiscal é emitida fora do sistema (D5): confira as cobranças pagas.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Recebido" value={brl(ledger.collectedCents)} />
        <Stat label="Estornado" value={brl(ledger.refundedCents)} />
        <Stat label="Líquido" value={brl(ledger.netCents)} />
        <Stat label="Cobranças pagas" value={String(ledger.paidCharges)} />
        <Stat
          label="Chargebacks"
          value={String(ledger.chargebacks)}
          tone={ledger.chargebacks ? "alert" : undefined}
        />
        <Stat
          label="Pagamentos recusados"
          value={String(ledger.rejectedAttempts)}
        />
        <Stat
          label="Estornos a decidir"
          value={String(ledger.refundsAwaitingAction)}
          tone={ledger.refundsAwaitingAction ? "alert" : undefined}
        />
        <Stat
          label="Pendências de conciliação"
          value={String(ledger.openReconciliation)}
          tone={ledger.openReconciliation ? "alert" : undefined}
        />
      </div>
      {ledger.externalRefunds > 0 ? (
        <p role="status" className="text-sm text-amber-200">
          {ledger.externalRefunds} cobrança(s) foram estornadas direto no
          Mercado Pago, sem pedido no sistema. Confira.
        </p>
      ) : null}

      {done ? (
        <p role="status" className="text-sm text-emerald-300">
          {done}
        </p>
      ) : null}

      <Card className="border-white/10 bg-white/5">
        <CardContent className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Pedidos de estorno</h3>
          {refunds.length === 0 ? (
            <p className="text-sm text-navy-100/70">
              Nenhum pedido de estorno.
            </p>
          ) : (
            <ul className="divide-y divide-white/10">
              {refunds.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
                  <span className="min-w-0 break-words">
                    <strong>{row.organizationName}</strong> ·{" "}
                    {brl(row.amountCents)} · {date(row.createdAt)} ·{" "}
                    {row.requestedByKind === "holder"
                      ? "pedido pelo cliente"
                      : "aberto pela equipe"}
                    {row.withinWithdrawal ? (
                      <Badge variant="info" size="sm" className="ml-2">
                        Direito de arrependimento (7 dias)
                      </Badge>
                    ) : null}
                    <span className="block text-navy-100/60">{row.reason}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant={STATUS[row.status].variant} size="sm">
                      {STATUS[row.status].label}
                    </Badge>
                    {row.status === "requested" ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setNote("");
                            setAction({
                              kind: "decide",
                              row,
                              decision: "approve",
                            });
                          }}
                        >
                          Aprovar
                        </Button>
                        {!row.withinWithdrawal ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setNote("");
                              setAction({
                                kind: "decide",
                                row,
                                decision: "deny",
                              });
                            }}
                          >
                            Negar
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                    {row.status === "approved" || row.status === "failed" ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setAction({ kind: "execute", row })}
                      >
                        Executar estorno
                      </Button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {ledger.recent.length > 0 ? (
        <Card className="border-white/10 bg-white/5">
          <CardContent className="space-y-2 p-4">
            <h3 className="text-sm font-semibold">Últimas cobranças</h3>
            <ul className="divide-y divide-white/10 text-sm">
              {ledger.recent.map((c) => (
                <li
                  key={c.chargeId}
                  className="flex flex-wrap justify-between gap-2 py-2"
                >
                  <span>{c.organizationName}</span>
                  <span className="tabular-nums">
                    {brl(c.amountCents)} · {c.status}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {action ? (
        <Modal
          title={
            action.kind === "execute"
              ? "Executar estorno"
              : action.decision === "approve"
                ? "Aprovar estorno"
                : "Negar estorno"
          }
          onClose={() => (busy ? undefined : close())}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                autoFocus
                onClick={close}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant={
                  action.kind === "decide" && action.decision === "deny"
                    ? "destructive"
                    : "primary"
                }
                disabled={
                  busy || (action.kind === "decide" && note.trim().length < 10)
                }
                onClick={() => void confirm()}
              >
                {busy ? "Enviando…" : "Confirmar"}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              {action.kind === "execute"
                ? "O Mercado Pago devolverá "
                : action.decision === "approve"
                  ? "Você autoriza devolver "
                  : "Você nega a devolução de "}
              <strong>{brl(action.row.amountCents)}</strong> a{" "}
              <strong>{action.row.organizationName}</strong>.
              {action.kind === "execute"
                ? " A assinatura é cancelada no Mercado Pago se o estorno for total. Esta ação fica registrada com o seu nome."
                : ""}
            </p>
            {action.kind === "decide" ? (
              <div>
                <label
                  htmlFor="estorno-nota"
                  className="mb-1 block text-xs font-medium text-navy-100/60"
                >
                  Justificativa (mínimo 10 caracteres)
                </label>
                <textarea
                  id="estorno-nota"
                  className={fieldCls}
                  rows={3}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-orange-200">
                {error}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
