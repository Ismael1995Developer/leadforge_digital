import { redirect } from "next/navigation";

/** A entrada da Gestão SaaS é a Visão geral. */
export default function SaasIndexPage() {
  redirect("/dashboard/saas/visao-geral");
}
