import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTicketForm } from "@/lib/tickets/form-config";
import { TicketForm } from "@/components/tickets/TicketForm";

type Params = { params: Promise<{ space: string }> };

/**
 * Página PÚBLICA de abertura de chamado, por espaço (/abrir-chamado/[space]).
 * Não indexável (utilitária). 404 se o espaço não tiver o formulário habilitado.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { space } = await params;
  const cfg = getTicketForm(space);
  return {
    title: cfg ? `Abrir chamado · ${cfg.brand.name}` : "Abrir chamado",
    robots: { index: false, follow: false },
  };
}

export default async function AbrirChamadoPage({ params }: Params) {
  const { space } = await params;
  const cfg = getTicketForm(space);
  if (!cfg || !cfg.enabled) notFound();

  return <TicketForm space={space} config={cfg} />;
}
