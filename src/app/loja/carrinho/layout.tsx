import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Carrinho de Compras | Code Dev",
  description: "Revise os itens do seu carrinho antes de finalizar a compra. Entrega rápida e pagamento seguro.",
  robots: {
    index: false,
    follow: true,
  },
  openGraph: {
    title: "Carrinho de Compras | Code Dev",
    description: "Revise os itens do seu carrinho antes de finalizar a compra.",
    type: "website",
  },
};

export default function CarrinhoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
