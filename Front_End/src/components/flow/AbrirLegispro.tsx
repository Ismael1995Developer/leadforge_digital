"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";

/**
 * Botão "Abrir LegisPro" (Feature-033.D2) em /conta/plano. O servidor devolve o
 * link de acesso de uso único (5 min); o navegador só segue para ele.
 */
export function AbrirLegispro({ aviso = false }: { aviso?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(
    aviso ? "Não foi possível abrir o LegisPro agora. Tente de novo." : null,
  );

  async function open() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/saas/legispro/abrir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const body = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;
      if (res.ok && body?.url) {
        window.location.assign(body.url);
        return;
      }
      setMessage(body?.error ?? "Não foi possível abrir o LegisPro agora.");
    } catch {
      setMessage("Não foi possível abrir o LegisPro agora.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="primaryContrast"
        disabled={busy}
        onClick={() => void open()}
      >
        {busy ? "Abrindo…" : "Abrir LegisPro"}
      </Button>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}
