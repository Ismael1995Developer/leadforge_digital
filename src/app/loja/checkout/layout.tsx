import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Finalizar Compra | Checkout Seguro | Code Dev",
  description: "Finalize sua compra de forma segura. Pagamento protegido e entrega rápida para todo Brasil.",
  robots: {
    index: false,
    follow: true,
  },
  openGraph: {
    title: "Finalizar Compra | Code Dev",
    description: "Finalize sua compra de forma segura.",
    type: "website",
  },
};

export default function CheckoutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
