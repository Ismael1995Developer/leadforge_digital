"use client";

import { useEffect } from "react";
import { trackFbqEvent, captureAttribution } from "../../lib/tracking";
import { PLANOS } from "../../content/plataforma";

/**
 * Efeitos de Pixel da LP de WhatsApp+IA: sem render (retorna null), só existe
 * pelo useEffect. Captura a atribuição de campanha (fbclid/UTMs) e dispara o
 * ViewContent com o grupo de planos assim que a página monta.
 */
export function PlataformaPixelEvents() {
  useEffect(() => {
    captureAttribution();
    trackFbqEvent("ViewContent", {
      content_name: "CRM WhatsApp IA - Planos",
      content_type: "product_group",
      content_ids: PLANOS.map((plano) => plano.id),
      currency: "BRL",
    });
  }, []);

  return null;
}
