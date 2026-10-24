import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import { TicketForm } from "@frontend/components/tickets/TicketForm";
import { getSpaceLogo } from "@backend/lib/marca/repository";

type Params = { params: Promise<{ space: string }> };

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

  const dbLogo = await getSpaceLogo(space);
  const effectiveCfg = dbLogo
    ? { ...cfg, brand: { ...cfg.brand, logoUrl: `/api/marca/${space}/logo` } }
    : cfg;

  return <TicketForm space={space} config={effectiveCfg} />;
}
