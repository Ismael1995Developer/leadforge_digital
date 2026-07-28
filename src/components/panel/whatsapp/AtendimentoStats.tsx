"use client";

import { CheckCircle2, Clock3, MessagesSquare, Timer } from "lucide-react";
import type { SpaceId } from "@/lib/spaces/config";
import { useWhatsApp } from "./WhatsAppProvider";

/**
 * Faixa de métricas rápidas do atendimento (conta ativa): conversas em
 * aberto, aguardando primeira resposta, resolvidas hoje e tempo médio de
 * resposta. Calculada a partir das conversas já carregadas no contexto — sem
 * endpoint próprio, então é uma aproximação (não pagina histórico fechado
 * antigo).
 */
export function AtendimentoStats({ account }: { account: SpaceId | null }) {
  const { chatsOf } = useWhatsApp();
  const chats = account ? chatsOf(account) : [];

  let waiting = 0;
  let open = 0;
  let resolvedToday = 0;
  const responseSamples: number[] = [];

  for (const chat of chats) {
    const inbox = chat.inbox;
    if (!inbox) continue;
    if (inbox.status !== "encerrado") open += 1;
    if (inbox.status === "novo" || inbox.status === "aguardando") waiting += 1;
    if (
      inbox.status === "encerrado" &&
      inbox.closedAt &&
      isToday(inbox.closedAt)
    ) {
      resolvedToday += 1;
    }
    if (inbox.lastInboundAt && inbox.lastOutboundAt) {
      const inbound = new Date(inbox.lastInboundAt).getTime();
      const outbound = new Date(inbox.lastOutboundAt).getTime();
      if (outbound > inbound)
        responseSamples.push((outbound - inbound) / 60000);
    }
  }

  const avgResponse =
    responseSamples.length > 0
      ? formatMinutes(
          responseSamples.reduce((sum, m) => sum + m, 0) /
            responseSamples.length,
        )
      : "—";

  const tiles = [
    {
      label: "Em aberto",
      value: String(open),
      icon: MessagesSquare,
      color: "text-navy-100 bg-white/10",
    },
    {
      label: "Aguardando",
      value: String(waiting),
      icon: Clock3,
      color: "text-sky-300 bg-sky-400/10",
    },
    {
      label: "Resolvidas hoje",
      value: String(resolvedToday),
      icon: CheckCircle2,
      color: "text-emerald-300 bg-emerald-400/10",
    },
    {
      label: "Tempo médio de resposta",
      value: avgResponse,
      icon: Timer,
      color: "text-violet-300 bg-violet-400/10",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {tiles.map((tile) => (
        <div
          key={tile.label}
          className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"
        >
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tile.color}`}
          >
            <tile.icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold leading-tight text-white">
              {tile.value}
            </p>
            <p className="truncate text-[11px] text-navy-100/45">
              {tile.label}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}
