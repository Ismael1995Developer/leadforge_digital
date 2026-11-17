import { redirect } from "next/navigation";

/** A raiz de Crescimento abre a primeira seção. */
export default function SaasGrowthPage() {
  redirect("/dashboard/saas/crescimento/indicacoes");
}
