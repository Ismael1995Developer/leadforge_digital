"use client";

import { useSitePackageLeadDialog } from "./SitePackageLeadDialogProvider";
import type { PublicSitePackageDTO } from "@/lib/sitePackages/types";

/**
 * CTA de um pacote público (Combos Site). `CUSTOM_URL` linka direto (o
 * botão sempre foi um link, não precisa de formulário); os demais tipos
 * abrem o formulário de captura antes de seguir o fluxo (checkout Mercado
 * Pago, trial ou proposta) — ver SitePackageLeadDialog.
 */
export function SitePackageCtaButton({
  pkg,
  origin,
  className,
  children,
  onClick,
}: {
  pkg: PublicSitePackageDTO;
  origin: string;
  className?: string;
  children: React.ReactNode;
  /** Disparado antes de abrir o formulário (ex.: evento AddToCart do Pixel). */
  onClick?: () => void;
}) {
  const { open } = useSitePackageLeadDialog();

  if (pkg.ctaType === "CUSTOM_URL" && pkg.destinationUrl) {
    return (
      <a
        href={pkg.destinationUrl}
        target={pkg.destinationUrl.startsWith("http") ? "_blank" : undefined}
        rel={pkg.destinationUrl.startsWith("http") ? "noreferrer" : undefined}
        className={className}
        onClick={onClick}
      >
        {children}
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        onClick?.();
        open(pkg, origin);
      }}
      className={className}
    >
      {children}
    </button>
  );
}
