import { redirect } from "next/navigation";
import { CRMBoard } from "@frontend/components/panel/crm/CRMBoard";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function CRMPage() {
  const space = await getActiveSpace();
  if (!space.showCrm) redirect("/dashboard");
  return <CRMBoard key={space.id} space={space} />;
}
