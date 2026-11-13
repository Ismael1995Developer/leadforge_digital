"use client";

import { useRef, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import type { PublicOfferAddon } from "@backend/lib/saas-catalog/public-offer";

export interface ContractedAddon {
  addonKey: string;
  status: string;
  effectiveFromPeriodStart: string;
  endsAt: string | null;
}

interface Quote {
  quote: {
    effectivePeriodStart: string;
    lineAmountCents: number;
    nextRenewalCents: number;
    termsVersion: string;
    issuedAt: string;
  };
  quoteHash: string;
}

const LIVE = new Set(["scheduled", "active", "removal_scheduled"]);

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now()}${Math.random().toString(36).slice(2)}0000000000`;
}

async function send(
  body: unknown,
  idempotencyKey: string,
): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch("/api/saas/assinaturas/alteracoes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(body),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

function errorText(status: number): string {
  if (status === 403) {
    return "Ative a verificação em duas etapas na sua conta para alterar a assinatura.";
  }
  if (status === 409) {
    return "O valor mudou ou já existe uma alteração em andamento. Atualize a página.";
  }
  return "Não foi possível concluir agora. Tente de novo.";
}

/**
 * Recursos extras da assinatura (Feature-029.3): o cliente contrata e cancela
 * quando quiser. O valor é sempre o da cotação do servidor (hash + aceite); a
 * mudança vale a partir do PRÓXIMO período, sem proporcional. Cancelar abre um
 * aviso do que muda antes de confirmar.
 */
export function FlowExtras({
  subscriptionId,
  packageCode,
  billingCycle,
  offerAddons,
  contracted,
  onChanged,
}: {
  subscriptionId: string;
  packageCode: string;
  billingCycle: "monthly" | "yearly";
  offerAddons: PublicOfferAddon[];
  contracted: ContractedAddon[];
  onChanged: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState<{
    addon: PublicOfferAddon;
    quote: Quote;
  } | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [removing, setRemoving] = useState<PublicOfferAddon | null>(null);
  const idem = useRef(newKey());

  const available = offerAddons.filter((addon) =>
    addon.packages.includes(
      packageCode as PublicOfferAddon["packages"][number],
    ),
  );
  if (available.length === 0) return null;

  const liveOf = (key: string) =>
    contracted.find((c) => c.addonKey === key && LIVE.has(c.status));

  async function askQuote(addon: PublicOfferAddon) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/saas/assinaturas/alteracoes/cotacao?subscriptionId=${encodeURIComponent(
          subscriptionId,
        )}&action=addon_add&target=${encodeURIComponent(addon.key)}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("quote");
      idem.current = newKey();
      setAccepted(false);
      setAdding({ addon, quote: (await res.json()) as Quote });
    } catch {
      setMessage("Não foi possível calcular o valor agora. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmAdd() {
    if (!adding || !accepted) return;
    setBusy(true);
    const { addon, quote } = adding;
    const res = await send(
      {
        action: "addon_add",
        subscriptionId,
        addonKey: addon.key,
        quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
        consent: { accepted: true, termsVersion: quote.quote.termsVersion },
      },
      idem.current,
    );
    setBusy(false);
    if (!res.ok) {
      setAdding(null);
      setMessage(errorText(res.status));
      return;
    }
    setAdding(null);
    setMessage(
      `${addon.label} contratado: começa em ${day(quote.quote.effectivePeriodStart)}.`,
    );
    await onChanged();
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusy(true);
    const addon = removing;
    const res = await send(
      { action: "addon_remove", subscriptionId, addonKey: addon.key },
      newKey(),
    );
    setBusy(false);
    setRemoving(null);
    setMessage(
      res.ok
        ? `Cancelamento de ${addon.label} agendado para o fim do período já pago.`
        : errorText(res.status),
    );
    if (res.ok) await onChanged();
  }

  return (
    <section aria-labelledby="extras-cliente" className="space-y-3">
      <h3 id="extras-cliente" className="text-base font-semibold">
        Recursos extras
      </h3>
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
      <ul className="grid gap-4 md:grid-cols-2">
        {available.map((addon) => {
          const live = liveOf(addon.key);
          const cents =
            billingCycle === "yearly" ? addon.yearlyCents : addon.monthlyCents;
          return (
            <li key={addon.key}>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">{addon.label}</h4>
                  {live ? (
                    <Badge
                      variant={
                        live.status === "removal_scheduled"
                          ? "warning"
                          : "success"
                      }
                    >
                      {live.status === "scheduled"
                        ? `Começa em ${day(live.effectiveFromPeriodStart)}`
                        : live.status === "removal_scheduled"
                          ? `Termina em ${live.endsAt ? day(live.endsAt) : "breve"}`
                          : "Contratado"}
                    </Badge>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {addon.summary ? <p>{addon.summary}</p> : null}
                  {cents === null ? (
                    <p>
                      Sem cobrança{" "}
                      {billingCycle === "yearly" ? "anual" : "mensal"} para este
                      recurso.
                    </p>
                  ) : (
                    <p className="text-lg font-semibold">
                      {brl(cents)}{" "}
                      <span className="text-xs font-normal">
                        {billingCycle === "yearly" ? "por ano" : "por mês"}
                      </span>
                    </p>
                  )}
                  {live ? (
                    live.status === "removal_scheduled" ? null : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setRemoving(addon)}
                      >
                        Cancelar {addon.label}
                      </Button>
                    )
                  ) : (
                    <Button
                      type="button"
                      disabled={busy || cents === null}
                      onClick={() => void askQuote(addon)}
                    >
                      Contratar {addon.label}
                    </Button>
                  )}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>

      <Dialog
        open={adding !== null}
        onOpenChange={(open) => (open ? null : setAdding(null))}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Contratar {adding?.addon.label}</DialogTitle>
            <DialogDescription>
              Vale a partir de{" "}
              {adding ? day(adding.quote.quote.effectivePeriodStart) : ""}, no
              próximo período, sem cobrança proporcional.
            </DialogDescription>
          </DialogHeader>
          {adding ? (
            <div className="space-y-3 text-sm">
              <p>
                Valor do recurso:{" "}
                <strong>{brl(adding.quote.quote.lineAmountCents)}</strong>.
                Próxima cobrança com ele:{" "}
                <strong>{brl(adding.quote.quote.nextRenewalCents)}</strong>.
              </p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(e) => setAccepted(e.target.checked)}
                />
                <span>Li e aceito os termos desta contratação.</span>
              </label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  disabled={busy || !accepted}
                  onClick={() => void confirmAdd()}
                >
                  Confirmar contratação
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAdding(null)}
                >
                  Voltar
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => (open ? null : setRemoving(null))}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancelar {removing?.label}?</DialogTitle>
            <DialogDescription>
              Leia antes de confirmar: o que muda quando o recurso termina.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p>
              O recurso continua até o fim do período que você já pagou. Depois
              disso, a cota volta ao limite do seu plano.
            </p>
            <p>
              O que passar do limite do plano fica{" "}
              <strong>somente para leitura e exportação</strong>, e usuários
              além do limite <strong>perdem o acesso</strong>. Nenhum dado é
              apagado automaticamente, mas você não conseguirá criar novos itens
              acima da cota até contratar de novo.
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                disabled={busy}
                onClick={() => void confirmRemove()}
              >
                Sim, cancelar o recurso
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRemoving(null)}
              >
                Manter
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
