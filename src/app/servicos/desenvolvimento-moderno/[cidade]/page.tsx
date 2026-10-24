import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ServicoLocalTemplate } from "@website/components/templates/ServicoLocalTemplate";
import {
  encontrarPaginaServicoLocal,
  metadataServicoLocal,
  paginasDoServico,
} from "@website/content/litoral-norte";

/** Criação de sites e landing pages numa localidade do Litoral Norte gaúcho. */

type Params = { params: Promise<{ cidade: string }> };

// Só as localidades de `content/litoral-norte` existem; o resto é 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return paginasDoServico("sites").map((p) => ({
    cidade: p.localidade.slug,
  }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { cidade } = await params;
  const pagina = encontrarPaginaServicoLocal("sites", cidade);
  return pagina ? metadataServicoLocal(pagina) : {};
}

export default async function SitesLocalPage({ params }: Params) {
  const { cidade } = await params;
  const pagina = encontrarPaginaServicoLocal("sites", cidade);
  if (!pagina) notFound();
  return <ServicoLocalTemplate pagina={pagina} />;
}
