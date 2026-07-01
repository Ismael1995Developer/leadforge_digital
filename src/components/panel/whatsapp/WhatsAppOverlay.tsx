"use client";

import { useWhatsApp } from "./WhatsAppProvider";
import { WhatsAppPanel } from "./WhatsAppPanel";

/**
 * Monta o painel de WhatsApp sobreposto quando aberto. O gatilho de abertura
 * fica no card do "Meu Dia" (WhatsAppLauncherCard) — não há botão flutuante.
 * Mantido no layout do painel para persistir entre navegações.
 */
export function WhatsAppOverlay() {
  const { open } = useWhatsApp();
  return open ? <WhatsAppPanel /> : null;
}
