"use client";

import { useEffect, useRef } from "react";
import { trackFbqEvent, captureAttribution } from "@backend/lib/tracking";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";

/**
 * Efeitos de Pixel da LP de WhatsApp+IA: sem render (retorna null), só existe
 * pelo useEffect. Captura a atribuição de campanha (fbclid/UTMs) e dispara o
 * ViewContent com o grupo de planos assim que a página monta. `content_ids`
 * usa os mesmos ids de SitePackage do AddToCart (PlanosPricing) — precisa
 * bater pro Meta conseguir casar os dois eventos no funil.
 */
export function PlataformaPixelEvents({
  sitePackages,
}: {
  sitePackages: PublicSitePackageDTO[];
}) {
  // Ref em vez de dependência: o ViewContent deve disparar só na 1ª montagem
  // (evento de página), não repetir se a referência de `sitePackages` mudar.
  const sitePackagesRef = useRef(sitePackages);
  sitePackagesRef.current = sitePackages;

  useEffect(() => {
    captureAttribution();
    trackFbqEvent("ViewContent", {
      content_name: "CRM WhatsApp IA - Planos",
      content_type: "product_group",
      content_ids: sitePackagesRef.current.map((pkg) => pkg.id),
      currency: "BRL",
    });
  }, []);

  return null;
}
