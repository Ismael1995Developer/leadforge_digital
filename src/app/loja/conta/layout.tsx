import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Minha Conta | Área do Cliente | Code Dev",
  description: "Acesse sua conta para ver pedidos, endereços e dados pessoais.",
  robots: {
    index: false,
    follow: true,
  },
};

export default function ContaLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
