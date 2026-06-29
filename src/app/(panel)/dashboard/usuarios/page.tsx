import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { UsuariosView } from "@/components/panel/usuarios/UsuariosView";

export const dynamic = "force-dynamic";

export default async function UsuariosPage() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  // Área exclusiva de administradores.
  if (role !== "admin") redirect("/dashboard");
  return <UsuariosView />;
}
