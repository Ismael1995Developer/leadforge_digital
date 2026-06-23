import { redirect } from "next/navigation";
import { TemplatesList } from "@/components/panel/templates/TemplatesList";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const space = await getActiveSpace();
  if (!space.showCommercial) redirect("/dashboard");
  return <TemplatesList key={space.id} space={space} />;
}
