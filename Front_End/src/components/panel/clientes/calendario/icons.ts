/**
 * Ícone por canal/tipo de item do Calendário Editorial. `lucide-react` não
 * tem marca oficial de WhatsApp/TikTok — usa o mesmo ícone já convencionado
 * no módulo de WhatsApp do painel (MessageCircle) e um genérico pro resto.
 */

import {
  Instagram,
  Facebook,
  MessageCircle,
  Mail,
  Linkedin,
  Share2,
  Handshake,
  PartyPopper,
  Clapperboard,
  CircleDot,
  type LucideIcon,
} from "lucide-react";

export function networkIcon(network: string | null | undefined): LucideIcon {
  switch (network) {
    case "INSTAGRAM":
      return Instagram;
    case "FACEBOOK":
      return Facebook;
    case "WHATSAPP":
      return MessageCircle;
    case "EMAIL":
      return Mail;
    case "LINKEDIN":
      return Linkedin;
    default:
      return Share2;
  }
}

/**
 * Ícone por formato do post (Reels/Stories têm ícone próprio — o resto
 * segue o ícone do canal). `postType` é texto livre; casa pelo prefixo pra
 * tolerar variações ("Reels"/"reel"...) sem exigir um enum aqui.
 */
export function formatIcon(
  postType: string | null | undefined,
  network: string | null | undefined,
): LucideIcon {
  const t = (postType ?? "").toLowerCase();
  if (t.startsWith("reel")) return Clapperboard;
  if (t.startsWith("stor")) return CircleDot;
  return networkIcon(network);
}

/** Ícone de reunião (item type=REUNIAO). */
export const MeetingIcon = Handshake;

/** Ícone de data comemorativa (referência, não é um ContentPost). */
export const HolidayIcon = PartyPopper;
