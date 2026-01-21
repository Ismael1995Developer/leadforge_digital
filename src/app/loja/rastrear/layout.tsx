import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Rastrear Encomenda | Acompanhe seu Pedido | Code Dev",
  description: "Rastreie seu pedido usando o código de rastreamento. Acompanhe a entrega em tempo real.",
  openGraph: {
    title: "Rastrear Encomenda | Code Dev",
    description: "Acompanhe seu pedido em tempo real.",
    type: "website",
  },
};

export default function RastrearLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
