import { redirect } from "next/navigation";

/** Até a Visão geral (019.2), a entrada da Gestão SaaS é Organizações. */
export default function SaasIndexPage() {
  redirect("/dashboard/saas/organizacoes");
}
