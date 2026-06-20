import type { Metadata } from "next";

export const metadata: Metadata = {
  title:
    "Autoridade Local 360 - Sistema Completo de Geração de Clientes | Desenvolvimento Profissional",
  description:
    "Sistema estruturado para gerar e medir clientes na sua região. Landing page estratégica, SEO + GEO, relatórios mensais e muito mais. Ideal para advogados, eletricistas e prestadores de serviço.",
  openGraph: {
    title: "Autoridade Local 360 - Sistema Completo de Geração de Clientes",
    description:
      "Sistema estruturado para gerar e medir clientes na sua região. Landing page estratégica, SEO + GEO, relatórios mensais.",
    type: "website",
  },
};

export default function AutoridadeLocal360Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
