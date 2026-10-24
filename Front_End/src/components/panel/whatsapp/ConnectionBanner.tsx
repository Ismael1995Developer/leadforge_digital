"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import type { SpaceId } from "@backend/lib/spaces/config";
import { useWhatsApp } from "./WhatsAppProvider";

/** Só considera a conexão perdida depois de alguns segundos contínuos em
 *  "closed" — evita flicker em blips rápidos. O `EventSource` nativo já
 *  reconecta sozinho; isto é só sinalização visual para o atendente. */
const CLOSED_GRACE_MS = 3000;

/**
 * Avisa quando o canal de tempo real (SSE) cai — distinto do status de
 * pareamento do WhatsApp, que já tem sua própria tela (`NotConnected`).
 * Também serve como sinal aproximado de "sincronização atrasada": enquanto
 * o canal está fechado, mensagens novas só chegam pelos pollings de
 * segurança, não instantaneamente.
 */
export function ConnectionBanner({ account }: { account: SpaceId }) {
  const { sseStatusOf, refreshChats } = useWhatsApp();
  const status = sseStatusOf(account);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (status !== "closed") {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), CLOSED_GRACE_MS);
    return () => clearTimeout(timer);
  }, [status]);

  if (!visible) return null;

  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="flex-1">
        Conexão em tempo real perdida — reconectando… mensagens novas podem
        demorar a aparecer.
      </span>
      <button
        type="button"
        onClick={() => void refreshChats(account)}
        className="shrink-0 rounded-full border border-amber-400/30 px-2.5 py-1 font-medium text-amber-100 transition-colors hover:bg-amber-400/10"
      >
        Atualizar agora
      </button>
    </div>
  );
}
