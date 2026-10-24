import { redirect } from "next/navigation";
import { ArquivosView } from "@frontend/components/panel/arquivos/ArquivosView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function ArquivosPage() {
  const space = await getActiveSpace();
  if (!space.showFiles) redirect("/dashboard");
  return <ArquivosView key={space.id} space={space} />;
}
