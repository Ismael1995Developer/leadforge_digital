import { redirect } from "next/navigation";

/** Endereço antigo (Feature-012): a consulta virou a aba Organizações. */
export default function SaasCatalogRedirect() {
  redirect("/dashboard/saas/organizacoes");
}
