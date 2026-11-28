"use client";

import { useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@frontend/components/ui/Dialog";
import type {
  MonitoringAdminItem,
  MonitoringAdminSummary,
} from "@backend/lib/saas-legispro-bridge/monitoring/repository";
import type { MonitoringAction } from "@backend/lib/saas-legispro-bridge/monitoring/types";

const OPEN = new Set([
  "NEW",
  "IN_PROGRESS",
  "WAITING_INFO",
  "REGISTERED_AT_VENDOR",
]);

const ACTION_LABEL: Record<MonitoringAction, string> = {
  iniciar: "Iniciar atendimento",
  "pedir-informacoes": "Solicitar informações",
  cadastrado: "Cadastro realizado no SIJ",
  ativar: "Confirmar ativação",
  desativado: "Confirmar remoção no SIJ",
  falha: "Registrar falha",
  "liberar-retro": "Liberar retroativo",
  suspender: "Suspender",
  cancelar: "Cancelar",
};

/** Texto da confirmação explícita das ações sensíveis. */
const CONFIRM_TEXT: Partial<Record<MonitoringAction, string>> = {
  ativar:
    "Confirmo que a OAB foi cadastrada e está ATIVA no fornecedor SIJ. Só então o LegisPro passa a monitorar.",
  desativado: "Confirmo que a OAB foi removida da conta do fornecedor SIJ.",
  suspender: "Confirmo a suspensão do monitoramento desta OAB.",
  cancelar: "Confirmo o cancelamento deste pedido.",
};

/** Ações oferecidas na linha; o servidor decide de novo (regra no backend). */
export function actionsFor(item: MonitoringAdminItem): MonitoringAction[] {
  const out: MonitoringAction[] = [];
  const open = OPEN.has(item.status);
  const activate = item.operation === "ACTIVATE";
  if (item.status === "NEW" || item.status === "WAITING_INFO")
    out.push("iniciar");
  if (open) out.push("pedir-informacoes");
  if (activate && open && item.status !== "REGISTERED_AT_VENDOR")
    out.push("cadastrado");
  if (activate && item.status === "REGISTERED_AT_VENDOR") out.push("ativar");
  if (!activate && open) out.push("desativado");
  if (item.retro?.kind === "PAID" && item.retro.status === "AWAITING_PAYMENT") {
    out.push("liberar-retro");
  }
  if (activate && item.status === "ACTIVATED") out.push("suspender");
  if (open) out.push("falha");
  if (open || item.status === "ACTIVATED" || item.status === "SUSPENDED") {
    out.push("cancelar");
  }
  return out;
}

const brl = (cents: number | null) =>
  cents === null
    ? "—"
    : (cents / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(d);
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-navy-100/70">{label}</p>
        <p className="mt-1 text-2xl font-semibold">{value}</p>
        {hint ? <p className="mt-1 text-xs text-navy-100/60">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

/**
 * Gestão SaaS → Monitoramento LegisPro (Feature-063). Fila dos pedidos do SIJ,
 * prazos de 24 h, retroativos, cancelamentos e números financeiros. Sem dado
 * jurídico: escritório, OAB, nome profissional e estados.
 */
export function SaasMonitoramentoView() {
  const [data, setData] = useState<{
    items: MonitoringAdminItem[];
    summary: MonitoringAdminSummary;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [onlyLate, setOnlyLate] = useState(false);
  const [dialog, setDialog] = useState<{
    item: MonitoringAdminItem;
    action: MonitoringAction;
  } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [code, setCode] = useState("");
  const [order, setOrder] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(
          `/api/painel/saas/monitoramento-legispro${onlyLate ? "?atrasados=1" : ""}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (!res.ok) throw new Error("api");
        setData(await res.json());
        setError(null);
      } catch (e) {
        if ((e as Error).name !== "AbortError")
          setError("Não foi possível carregar.");
      }
    })();
    return () => controller.abort();
  }, [reload, onlyLate]);

  function open(item: MonitoringAdminItem, action: MonitoringAction) {
    setDialog({ item, action });
    setConfirmed(false);
    setCode("");
    setOrder("");
  }

  async function submit() {
    if (!dialog) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/painel/saas/monitoramento-legispro/${dialog.item.id}/acao`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            acao: dialog.action,
            ...(CONFIRM_TEXT[dialog.action] ? { confirmacao: confirmed } : {}),
            ...(dialog.action === "falha" ? { codigo: code } : {}),
            ...(dialog.action === "liberar-retro"
              ? { serviceOrderId: order }
              : {}),
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "A ação não foi aceita.");
        return;
      }
      setDialog(null);
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  const s = data?.summary;
  const needsConfirm = dialog ? Boolean(CONFIRM_TEXT[dialog.action]) : false;
  const canSubmit =
    !busy &&
    (!needsConfirm || confirmed) &&
    (dialog?.action !== "falha" || /^[A-Za-z0-9_]{2,60}$/.test(code)) &&
    (dialog?.action !== "liberar-retro" || order.trim().length > 0);

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-navy-100/70">
        Pedidos de ativação e de remoção do monitoramento SIJ enviados pelo
        LegisPro. Prazo de ativação: até 24 horas. Cada ação volta ao LegisPro
        automaticamente; a OAB só fica ativa lá depois de &quot;Confirmar
        ativação&quot;.
      </p>

      {!s ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="OABs aguardando ativação" value={s.awaiting} />
          <Stat
            label="OABs cadastradas no SIJ"
            value={s.registeredAtVendor}
            hint="Ainda não ativas"
          />
          <Stat
            label="OABs ativas"
            value={s.activeReported ?? s.activeLocal}
            hint={
              s.activeReported === null
                ? "Pelos pedidos (LegisPro sem o dado)"
                : "Informado pelo LegisPro"
            }
          />
          <Stat label="Chamados atrasados" value={s.late} />
          <Stat
            label="Retroativos"
            value={s.retro.total}
            hint={`${s.retro.awaitingPayment} aguardando pagamento · ${s.retro.queuedOrRunning} liberados`}
          />
          <Stat
            label="Cancelamentos pendentes"
            value={s.pendingDeactivation}
            hint="Remover do fornecedor"
          />
          <Stat
            label="Custo do fornecedor (estimado)"
            value={
              s.cost.configured ? brl(s.cost.estimateCents) : "Não configurado"
            }
            hint={
              s.cost.configured
                ? `${brl(s.cost.unitCents)} × ${s.cost.basisUnits} (${s.cost.mode === "ONE_TIME" ? "cadastros no mês" : "OABs ativas/mês"})`
                : "Cadastre o recurso externo legispro.sij_oab"
            }
          />
          <Stat
            label="Receita SIJ / margem estimada"
            value={`${brl(s.revenue.addonsMonthlyCents + s.revenue.retroThisMonthCents)} / ${brl(s.marginEstimateCents)}`}
            hint="Extras do SIJ + retroativos do mês. SIJ incluso no Plus/Premium não entra (não é separável do pacote)."
          />
        </div>
      )}

      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlyLate}
            onChange={(e) => setOnlyLate(e.target.checked)}
          />
          Só atrasados
        </label>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setReload((n) => n + 1)}
        >
          Atualizar
        </Button>
        {s && s.pendingSync > 0 ? (
          <Badge variant="warning">
            {s.pendingSync} ação(ões) sincronizando com o LegisPro
          </Badge>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}

      <div className="space-y-3">
        {data?.items.map((item) => (
          <Card key={item.id}>
            <CardContent className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{item.organizationName}</span>
                <span className="text-sm text-navy-100/70">
                  OAB {item.oab}
                  {item.professionalName ? ` · ${item.professionalName}` : ""}
                </span>
                <Badge
                  variant={
                    item.operation === "DEACTIVATE" ? "secondary" : "info"
                  }
                  size="sm"
                >
                  {item.operation === "DEACTIVATE"
                    ? `Remoção (${item.reason ?? "—"})`
                    : "Ativação"}
                </Badge>
                <Badge
                  size="sm"
                  variant={
                    item.status === "ACTIVATED"
                      ? "success"
                      : item.status === "FAILED"
                        ? "error"
                        : "default"
                  }
                >
                  {item.statusLabel}
                </Badge>
                {item.overdue ? (
                  <Badge size="sm" variant="error">
                    Atrasado
                  </Badge>
                ) : item.slaStage === "NEAR" ? (
                  <Badge size="sm" variant="warning">
                    Vence em até 4 h
                  </Badge>
                ) : null}
                {item.paymentStatus === "awaiting_payment" ? (
                  <Badge size="sm" variant="default">
                    Aguardando pagamento
                  </Badge>
                ) : null}
                {item.pendingSync ? (
                  <Badge size="sm" variant="warning">
                    Sincronizando
                  </Badge>
                ) : null}
                {item.lastError ? (
                  <Badge size="sm" variant="error">
                    {item.lastError}
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-navy-100/70">
                Prazo: {when(item.slaDueAt)} · Plano: {item.packageCode ?? "—"}{" "}
                · Solicitante: {item.requester ?? "sistema"}
                {item.retro
                  ? ` · Retroativo ${item.retro.kind === "FREE" ? "gratuito" : "adicional"} (${item.retro.months ?? "—"} meses, ${item.retro.status ?? "—"})`
                  : ""}
                {item.ticketId
                  ? " · chamado aberto"
                  : " · chamado sendo criado"}
              </p>
              <div className="flex flex-wrap gap-2">
                {actionsFor(item).map((action) => (
                  <Button
                    key={action}
                    size="sm"
                    variant={
                      action === "cancelar" || action === "falha"
                        ? "outline"
                        : "secondary"
                    }
                    disabled={item.pendingSync}
                    onClick={() => open(item, action)}
                  >
                    {ACTION_LABEL[action]}
                  </Button>
                ))}
              </div>
              {item.history.length ? (
                <details className="text-xs text-navy-100/70">
                  <summary>
                    Histórico de atendimento ({item.history.length})
                  </summary>
                  <ul className="mt-1 space-y-0.5">
                    {item.history.map((h, i) => (
                      <li key={i}>
                        {when(h.at)} · {h.event} · {h.by}
                        {h.detail ? ` · ${h.detail}` : ""}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </CardContent>
          </Card>
        ))}
        {data && data.items.length === 0 ? (
          <p className="text-sm text-navy-100/70">Nenhum pedido.</p>
        ) : null}
      </div>

      <Dialog
        open={dialog !== null}
        onOpenChange={(v) => !v && setDialog(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog ? ACTION_LABEL[dialog.action] : ""}
            </DialogTitle>
            <DialogDescription>
              {dialog
                ? `${dialog.item.organizationName} · OAB ${dialog.item.oab}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {dialog && CONFIRM_TEXT[dialog.action] ? (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>{CONFIRM_TEXT[dialog.action]}</span>
            </label>
          ) : null}
          {dialog?.action === "falha" ? (
            <label className="block text-sm">
              Código da falha (ex.: VENDOR_REJECTED)
              <input
                className="mt-1 w-full rounded border px-2 py-1"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </label>
          ) : null}
          {dialog?.action === "liberar-retro" ? (
            <label className="block text-sm">
              Pedido de cobrança única pago (serviço sij_retroativo)
              <input
                className="mt-1 w-full rounded border px-2 py-1"
                value={order}
                onChange={(e) => setOrder(e.target.value.trim())}
              />
            </label>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Voltar
            </Button>
            <Button disabled={!canSubmit} onClick={() => void submit()}>
              Confirmar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
