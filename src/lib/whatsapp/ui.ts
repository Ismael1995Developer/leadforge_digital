/** Helpers puros de apresentação do módulo de WhatsApp (client-safe). */

import { SPACE_OPTIONS, type SpaceId } from "@/lib/spaces/config";
import type { SessionStatus } from "./types";

export function accountLabel(id: SpaceId): string {
  return SPACE_OPTIONS.find((o) => o.id === id)?.name ?? id;
}

export function accountDot(id: SpaceId): string {
  return SPACE_OPTIONS.find((o) => o.id === id)?.accent.dot ?? "bg-navy-100/40";
}

export interface StatusInfo {
  label: string;
  dot: string;
  text: string;
}

export function statusInfo(status: SessionStatus): StatusInfo {
  switch (status) {
    case "connected":
      return {
        label: "Conectado",
        dot: "bg-emerald-400",
        text: "text-emerald-300",
      };
    case "qr":
      return {
        label: "Aguardando QR",
        dot: "bg-amber-400",
        text: "text-amber-300",
      };
    case "connecting":
      return {
        label: "Conectando…",
        dot: "bg-amber-400",
        text: "text-amber-300",
      };
    case "disconnected":
      return {
        label: "Desconectado",
        dot: "bg-navy-100/30",
        text: "text-navy-100/50",
      };
    default:
      return {
        label: "Indisponível",
        dot: "bg-navy-100/20",
        text: "text-navy-100/40",
      };
  }
}

/** Iniciais para o avatar (1–2 letras). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return (parts[0]?.slice(0, 2) ?? "?").toUpperCase();
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

/** Número legível a partir do JID (`5554...@s.whatsapp.net` → `5554...`). */
export function jidToNumber(jid: string): string {
  const user = jid.split("@")[0] ?? jid;
  return user.split(":")[0] ?? user;
}

/** Horário curto: HH:MM se hoje, senão DD/MM. `ts` em segundos. */
export function formatStamp(ts: number): string {
  if (!ts) return "";
  const date = new Date(ts * 1000);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/** True para conversa de grupo. */
export function isGroupJid(jid: string): boolean {
  return jid.endsWith("@g.us");
}
