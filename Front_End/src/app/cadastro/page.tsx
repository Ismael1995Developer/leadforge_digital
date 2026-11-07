import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { publicSignupEnabled } from "@backend/lib/saas-signup/access";

import { CadastroWizard } from "./CadastroWizard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Criar conta",
  robots: { index: false, follow: false },
};

export default function CadastroPage() {
  if (!publicSignupEnabled()) notFound();
  return <CadastroWizard />;
}
