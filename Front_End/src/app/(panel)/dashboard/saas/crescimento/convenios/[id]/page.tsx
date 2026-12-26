import { ConvenioDetalhe } from "@frontend/components/panel/saas/convenios/ConvenioDetalhe";

/** Um convênio (Feature-079). Guard e espaço: `saas/layout.tsx`. */
export default async function SaasAgreementPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ConvenioDetalhe id={id} />;
}
