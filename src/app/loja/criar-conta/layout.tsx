import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Criar Conta | Cadastro | Code Dev",
  description: "Crie sua conta na nossa loja online. Acesso rápido, pedidos salvos e muito mais.",
  robots: {
    index: false,
    follow: true,
  },
};

export default function CriarContaLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
