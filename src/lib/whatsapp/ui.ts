/** Helpers puros de apresentação do módulo de WhatsApp (client-safe). */

import { SPACE_OPTIONS, type SpaceId } from "@/lib/spaces/config";
import { maskPhone } from "@/utils/masks";
import type {
  SessionError,
  SessionStatus,
  WaMessage,
  WaMessageType,
} from "./types";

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

/**
 * Normaliza o status vindo do gateway. Só existe por causa da janela de
 * transição: o gateway antigo mandava `"qr"`, o novo manda `"qr_ready"`, e os
 * dois containers são atualizados em momentos diferentes (o CD do gateway é
 * manual). Status desconhecido vira `"unknown"` — nunca `"connecting"`, que era
 * justamente o que prendia o painel em "Conectando…" para sempre.
 */
export function normalizeStatus(status: string | undefined): SessionStatus {
  switch (status) {
    case "qr":
    case "qr_ready":
      return "qr_ready";
    case "connected":
    case "connecting":
    case "disconnected":
    case "error":
    case "resetting":
      return status;
    default:
      return "unknown";
  }
}

/** Estados em que ainda há uma tentativa de conexão viva (spinner faz sentido). */
export function isTransitionalStatus(status: SessionStatus): boolean {
  const normalized = normalizeStatus(status);
  return (
    normalized === "connecting" ||
    normalized === "qr_ready" ||
    normalized === "resetting"
  );
}

export function statusInfo(status: SessionStatus): StatusInfo {
  switch (normalizeStatus(status)) {
    case "connected":
      return {
        label: "Conectado",
        dot: "bg-emerald-400",
        text: "text-emerald-300",
      };
    case "qr_ready":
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
    case "resetting":
      return {
        label: "Resetando…",
        dot: "bg-amber-400",
        text: "text-amber-300",
      };
    case "error":
      return {
        label: "Erro na conexão",
        dot: "bg-red-400",
        text: "text-red-300",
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

/**
 * Texto que o atendente lê quando a conexão para com erro. Explica o que fazer;
 * nunca expõe detalhe interno do gateway (host, porta, stack, token).
 */
export function sessionErrorMessage(error: SessionError | undefined): string {
  switch (error?.code) {
    case "WA_CONNECTION_405":
      return "Não foi possível registrar o dispositivo no WhatsApp. A conexão foi recusada antes da geração do QR. Tente novamente ou verifique a compatibilidade do gateway.";
    case "WA_LOGGED_OUT":
      return "Este número foi desconectado pelo celular. Resete a sessão para parear de novo.";
    case "WA_FORBIDDEN":
      return "O WhatsApp bloqueou o acesso deste número. Use outro número dedicado ao atendimento.";
    case "WA_MULTIDEVICE_MISMATCH":
      return "Incompatibilidade de multi-dispositivo. Resete a sessão para parear de novo.";
    case "QR_GENERATION_TIMEOUT":
      return "O QR não foi gerado no tempo esperado. Tente resetar a sessão.";
    case "WA_RECONNECT_EXHAUSTED":
      return "A conexão caiu várias vezes seguidas e as tentativas automáticas pararam. Tente conectar de novo.";
    case "WA_START_FAILED":
      return "O gateway não conseguiu iniciar a conexão. Tente resetar a sessão.";
    default:
      return "A conexão com o WhatsApp falhou. Tente resetar a sessão.";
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

/**
 * JID `@lid`: identificador interno que o WhatsApp usa no lugar do número de
 * alguns contatos. NÃO é telefone — exibir ou gravar os dígitos dele como se
 * fosse leva a "números" de 15 dígitos e cliente com WhatsApp errado.
 */
export function isLidJid(jid: string): boolean {
  return jid.endsWith("@lid");
}

/**
 * Telefone legível de uma conversa individual: `+55 (54) 9214-3922` no
 * Brasil, `+<dígitos>` fora. Vazio para grupo e `@lid` (não são telefone).
 */
export function jidToDisplayPhone(jid: string): string {
  if (!jid.endsWith("@s.whatsapp.net")) return "";
  const digits = jidToNumber(jid).replace(/\D/g, "");
  if (
    digits.startsWith("55") &&
    (digits.length === 12 || digits.length === 13)
  ) {
    return `+55 ${maskPhone(digits.slice(2))}`;
  }
  return digits ? `+${digits}` : "";
}

/** Nome de exibição: nome salvo, senão telefone formatado, senão o jid cru. */
export function chatDisplayName(jid: string, name?: string | null): string {
  if (name && name !== jid) return name;
  if (isLidJid(jid)) return "Contato do WhatsApp";
  return jidToDisplayPhone(jid) || jidToNumber(jid);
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

/**
 * Rótulo discreto de autoria para uma mensagem enviada (`fromMe: true`).
 * `null` = sem rótulo — mensagem antiga ou sem `senderType` gravado; a UI não
 * inventa autor, só omite o rótulo (fallback explícito, não erro).
 */
export function senderLabel(
  message: Pick<WaMessage, "senderType" | "senderName">,
): string | null {
  switch (message.senderType) {
    case "agent":
      return message.senderName || null;
    case "auto_reply":
      return "Resposta automática";
    case "away_message":
      return "Mensagem de ausência";
    case "flow":
      return "Fluxo automático";
    case "ai":
      return "Assistente IA";
    default:
      return null;
  }
}

/** Rótulo legível de uma fila/departamento — usado no filtro e no chip da linha. */
export function departmentLabel(value: string): string {
  const labels: Record<string, string> = {
    comercial: "Comercial",
    suporte: "Suporte",
    financeiro: "Financeiro",
  };
  return labels[value] ?? value.replace(/_/g, " ");
}

/**
 * Rótulo de prévia para mensagens sem texto (mídia, localização, etc).
 * Espelha `placeholderFor` em `gateway/src/session.ts` — o gateway é
 * standalone (sem pacote compartilhado, ver descrição em
 * gateway/package.json: "Reutilizável em outros projetos"), então os dois
 * mapas precisam ser mantidos em sincronia manualmente ao adicionar um tipo novo.
 */
export function mediaLabel(type: WaMessageType): string {
  const map: Record<WaMessageType, string> = {
    text: "Mensagem",
    image: "📷 Imagem",
    video: "🎬 Vídeo",
    audio: "🎙️ Áudio",
    document: "📄 Documento",
    sticker: "🩷 Figurinha",
    location: "📍 Localização",
    contact: "👤 Contato",
    other: "Mensagem não suportada",
  };
  return map[type];
}
