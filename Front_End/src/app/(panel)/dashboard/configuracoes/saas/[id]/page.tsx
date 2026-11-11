import { redirect } from "next/navigation";

/** Endereço antigo (Feature-012): o detalhe vive em Gestão SaaS. */
export default async function SaasOrganizationRedirect({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/dashboard/saas/organizacoes/${encodeURIComponent(id)}`);
}
