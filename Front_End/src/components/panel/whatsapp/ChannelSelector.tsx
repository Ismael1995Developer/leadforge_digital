"use client";

import type { ComponentType } from "react";
import { FaWhatsapp, FaTelegram, FaInstagram } from "react-icons/fa";
import { cn } from "@/utils/utils";
import { statusInfo } from "@backend/lib/whatsapp/ui";
import { useWhatsApp } from "./WhatsAppProvider";

interface ChannelDef {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** `false` = sem provider de inbox real implementado ainda — fica
   *  desabilitado com "Em breve", nunca fingindo uma integração que não
   *  existe. Vira `true` no dia em que um provider de verdade for plugado. */
  enabled: boolean;
}

const CHANNELS: ChannelDef[] = [
  { id: "whatsapp", label: "WhatsApp", icon: FaWhatsapp, enabled: true },
  { id: "telegram", label: "Telegram", icon: FaTelegram, enabled: false },
  { id: "instagram", label: "Direct", icon: FaInstagram, enabled: false },
];

/**
 * Seletor compacto de CANAIS no topo do inbox — substitui o antigo
 * `WhatsAppTabs`, que trocava de ESPAÇO (uma aba por conta/space). Aqui a
 * escolha é de canal, nunca de espaço: a conta de WhatsApp mostrada é sempre
 * a do Space ATIVO global (`WhatsAppProvider.activeAccountId`, travado no
 * `activeSpace` recebido do layout) — não há mais como alternar entre
 * espaços por dentro do Atendimento.
 *
 * Estruturado pra receber providers reais no futuro: cada entrada de
 * `CHANNELS` vira clicável/funcional assim que existir um provider de inbox
 * de verdade pra ela (Telegram/Instagram Direct) — até lá ficam desabilitadas
 * com "Em breve", sem nenhum dado/estado fabricado.
 */
export function ChannelSelector() {
  const { activeAccountId, statusOf, unreadOf } = useWhatsApp();
  const st = activeAccountId ? statusInfo(statusOf(activeAccountId)) : null;
  const unread = activeAccountId ? unreadOf(activeAccountId) : 0;

  return (
    <div
      role="tablist"
      aria-label="Canais de atendimento"
      className="flex items-center gap-1 border-b border-white/10 bg-whatsapp-header p-1.5"
    >
      {CHANNELS.map((channel) => {
        const Icon = channel.icon;
        return (
          <button
            key={channel.id}
            type="button"
            role="tab"
            aria-selected={channel.enabled}
            disabled={!channel.enabled}
            title={
              channel.enabled ? channel.label : `${channel.label} — Em breve`
            }
            className={cn(
              "relative flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-400",
              channel.enabled
                ? "bg-white/10 text-white"
                : "cursor-not-allowed text-navy-100/30",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{channel.label}</span>
            {channel.enabled && st && (
              <span
                className={cn("h-2 w-2 shrink-0 rounded-full", st.dot)}
                aria-hidden="true"
              />
            )}
            {channel.enabled && unread > 0 && (
              <span className="flex h-4 min-w-[1rem] shrink-0 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">
                {unread > 99 ? "99+" : unread}
                <span className="sr-only"> não lidas</span>
              </span>
            )}
            {!channel.enabled && (
              <span className="ml-0.5 rounded-full bg-white/5 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-navy-100/40">
                Em breve
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
