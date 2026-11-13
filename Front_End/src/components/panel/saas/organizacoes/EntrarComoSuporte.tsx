"use client";

import { useState } from "react";

import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Modal } from "@frontend/components/panel/Modal";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

/**
 * "Entrar como suporte" (Feature-030): o Master escolhe ESTA organização, o
 * sistema (Flow ou Legispro) e escreve o motivo; entra em modo somente
 * leitura. A autorização (Master com 2FA), a trilha e a validade ficam no
 * servidor.
 */
export function EntrarComoSuporte({
  organizationId,
  organizationName,
}: {
  organizationId: string;
  organizationName: string;
}) {
  const [product, setProduct] = useState<"flow" | "legispro" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enter() {
    if (!product) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/saas/suporte", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, product, reason }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        redirectUrl?: string;
        error?: string;
      };
      if (!res.ok || !body.redirectUrl) {
        setError(body.error ?? "Não foi possível entrar como suporte.");
        return;
      }
      window.location.assign(body.redirectUrl);
    } catch {
      setError("Não foi possível entrar como suporte.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="space-y-3 p-4">
        <h2 className="text-base font-semibold">Entrar como suporte</h2>
        <p className="text-sm text-navy-100/70">
          Veja o sistema como o cliente vê, em modo somente leitura. Cada
          entrada fica registrada com o motivo.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setProduct("flow")}
          >
            Entrar no LeadForge Flow
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setProduct("legispro")}
          >
            Entrar no Legispro
          </Button>
        </div>
      </CardContent>

      {product ? (
        <Modal
          title={`Suporte em ${organizationName}`}
          onClose={() => setProduct(null)}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setProduct(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={busy || reason.trim().length < 10}
                onClick={() => void enter()}
              >
                {busy ? "Entrando…" : "Entrar (somente leitura)"}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              Você vai abrir o{" "}
              <strong>
                {product === "flow" ? "LeadForge Flow" : "Legispro"}
              </strong>{" "}
              de <strong>{organizationName}</strong>. Nada poderá ser alterado e
              a entrada fica registrada.
            </p>
            <label htmlFor="suporte-motivo" className="block text-xs">
              Motivo do acesso (mínimo 10 caracteres)
            </label>
            <textarea
              id="suporte-motivo"
              rows={3}
              maxLength={300}
              className={fieldCls}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {error ? (
              <p role="alert" className="text-xs text-red-300">
                {error}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}
