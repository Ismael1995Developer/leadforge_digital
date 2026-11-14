import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import { resolveSignupProduct } from "@backend/lib/saas-signup/products";

import { CadastroWizard } from "./CadastroWizard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Criar conta",
  robots: { index: false, follow: false },
};

export default async function CadastroPage({
  searchParams,
}: {
  searchParams: Promise<{ produto?: string | string[] }>;
}) {
  if (!publicSignupEnabled()) notFound();
  // `?produto=` (Feature-032.3): lista fechada + o apelido `legispro`. Valor
  // desconhecido NÃO cai no Flow: a página não existe.
  const { produto } = await searchParams;
  const resolved = resolveSignupProduct(
    Array.isArray(produto) ? produto[0] : produto,
  );
  if (!resolved.ok) notFound();
  return <CadastroWizard produto={resolved.productKey} />;
}
