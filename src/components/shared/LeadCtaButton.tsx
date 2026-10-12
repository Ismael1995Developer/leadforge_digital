"use client";

import { useLeadDialog } from "./LeadDialogProvider";

/**
 * Botão simples que abre o popup de captação de leads.
 * Use em qualquer CTA do site que leva ao contato (nunca link `/#contato`):
 *
 * <LeadCtaButton origin="HeroSection" className="...">
 *   Solicitar diagnóstico digital <ArrowRight className="..." />
 * </LeadCtaButton>
 */
export function LeadCtaButton({
  children,
  className,
  origin,
  type = "button",
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  origin: string;
  type?: "button" | "submit";
  onClick?: () => void;
}) {
  const { open } = useLeadDialog();

  return (
    <button
      type={type}
      onClick={() => {
        onClick?.();
        open(origin);
      }}
      className={className}
    >
      {children}
    </button>
  );
}
