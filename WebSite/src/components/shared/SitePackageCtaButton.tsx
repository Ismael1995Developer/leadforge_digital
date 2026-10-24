"use client";

import { useSitePackageLeadDialog } from "./SitePackageLeadDialogProvider";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";

/**
 * CTA de um pacote público (Combos Site). Todo tipo de CTA abre o
 * formulário de captura antes de seguir o fluxo (checkout Mercado Pago,
 * trial, link personalizado ou proposta) — ver SitePackageLeadDialog. Dados
 * só são salvos/redirecionados depois que o backend confirma o formulário
 * (nunca um redirect direto e silencioso antes disso).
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
