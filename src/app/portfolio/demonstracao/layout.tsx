import type { Metadata } from "next";

/**
 * Páginas de empresas fictícias: fora do índice e do sitemap, para a busca
 * não associar um negócio inventado a um endereço ou nicho real.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: true },
};

export default function DemonstracaoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
