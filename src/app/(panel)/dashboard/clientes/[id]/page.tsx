import { ClienteDetail } from "@/components/panel/clientes/ClienteDetail";

export const dynamic = "force-dynamic";

export default async function ClienteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ClienteDetail id={id} />;
}
